import { zlibSync } from "fflate";
import { IMAGE_PREFIX,imageFit,parseSignatureImage,SIGNATURE_FILE_BYTES,signatureSource } from "../lib/signature-image";
import { pngChunk,signaturePng,signaturePngAtSize,signatureValue } from "./helpers/signature-image.mjs";
import { answerProblem } from "../lib/signing";
import { AnswerInk,SenderText } from "../components/answer-ink";
import { personName } from "../lib/person";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync,readFileSync } from "node:fs";
import Module from "node:module";
import { Children,createElement,isValidElement } from "react";
import { Collapse } from "../components/ui/collapse";
import { Dialog,DialogContent,DialogPortal } from "../components/ui/dialog";
import { AlertDialogContent,AlertDialogPortal } from "../components/ui/alert-dialog";
import { renderToStaticMarkup as renderMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import postcss from "postcss";
import { XMLParser } from "fast-xml-parser";
import { PDFDocument, PDFDict, PDFName, PDFString, degrees, PDFArray, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { fieldInput, recipientInput, draftInput, fieldInside, isTodaySomewhere, validateValues, valuesInput, type Field } from "../lib/model";
import { DRAW_PREFIX, parseDrawing } from "../lib/drawing";
import { areaOnPage,newFieldSize,placeOnPage,pageSize } from "../lib/page-place";
import { answerFrom,inReadingOrder,initialsOf,openFields,typable,type Answers,senderTextProblem } from "../lib/signing";
import { hash, verifier, verifyCode, newToken } from "../server/crypto";
import { inspectPdf, flatten, syntheticPdf, textPlacement, MAX_BYTES } from "../server/pdf";
import { boundedBody, body, sameOrigin, file,fileUse, handled } from "../server/http";
import { AppError } from "../server/errors";
import { returnPath,signedInDestination } from "../lib/login-return";
import { api,readFile,request } from "../lib/client-api";
import { managedSignInError } from "../lib/managed-auth-client";
import { envelopeStep,listFilters,noFilters,openEnvelope,withEnvelope,withEnvelopeStep,withEnvelopeTab,withFilters } from "../lib/envelope-address";
import { TaskAnswer } from "../components/use-task";
import { envelopeArrival,envelopeParts,envelopeStory } from "../lib/envelope-story";
import { dayNow,knownTimeZone,formatCalendarDay,formatMinute,formatMinuteUtc,formatSecondUtc,parseCalendarDay } from "../lib/dates";
import { counted } from "../lib/utils";
import { activityRow } from "../lib/activity-text";
import { plainProblems } from "../lib/plain-problem";
import { matchContacts } from "../components/person-input";
import { providerSend } from "../server/managed-mail";
import { originTrusted, trustedOrigins } from "../server/origins";
import { envelopeFilter,type Filters } from "../lib/filters";
import { personColor,SOFT_PALETTE } from "../lib/colors";
import { AVATAR_PALETTE,avatarInitials,avatarStyle,InitialsAvatar } from "../components/initials-avatar";
import { DocumentCover,EnvelopeRecipients,statusFilterOptions } from "../components/dashboard";
import { RecipientPill,RecipientOverflowList } from "../components/envelope-recipients";
import { recipientDisplay,packRecipientRows } from "../lib/recipient-layout";
import { TooltipProvider } from "../components/ui/tooltip";
import { Shell,ApiError } from "../components/app-kit";
import { AccordBrand } from "../components/accord-brand";
import { ContentLoader,PartLoader,StartLoader } from "../components/content-loader";
import { WorkspaceFrame } from "../components/workspace-frame";
import RouteLoading from "../app/loading";
import { Composer,EnvelopeEditor } from "../components/composer";
import { SettingsWorkspace,SettingsPage,SettingsNavigation,SettingsDeliveryLog,loadSettingsSection } from "../components/settings";
import { settingsSections,settingsHref,canAccessSettingsSection,brandingSettingsPayload,webhookSettingsPayload,type SettingsSectionId } from "../app/settings/sections";
import SettingsIndex from "../app/(workspace)/settings/page";
import ContactsSettingsPage from "../app/(workspace)/settings/contacts/page";
import BrandingSettingsPage from "../app/(workspace)/settings/branding/page";
import EmailJobsSettingsPage from "../app/(workspace)/settings/email-jobs/page";
import DeliveryLogSettingsPage from "../app/(workspace)/settings/delivery-log/page";
import WebhookSettingsPage from "../app/(workspace)/settings/webhook/page";
import TemplatesSettingsPage from "../app/(workspace)/settings/templates/page";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { addPerson,detailsProblems,draftStepOf,emptyDraft,envelopeDraftPayload,envelopePermissions,missingFields,namedByFile,opensEnvelopeDrawer,sameSaved,signingTurn,unsaved } from "../lib/envelope-wizard";
import type { EnvelopeView,RecipientView,WorkspaceView } from "../lib/ui-types";
import { signingPdfFixture, assertPdfMatchesScreen, assertTypedPdfMatchesScreen, drawnValue, paintedPages, pdfTextItems } from "./helpers/signing-pdf";
import { placeScript,scriptCode,scriptWidths } from "../lib/script-font";
import { fitText, textRoom, textWidth, MIN_TEXT_SIZE } from "../lib/field-text";

const router={bfcacheId:"fixture",back(){},forward(){},refresh(){},hmrRefresh(){},push(){},replace(){},prefetch(){}};
const renderToStaticMarkup=(node:Parameters<typeof renderMarkup>[0])=>renderMarkup(createElement(AppRouterContext.Provider,{value:router},node));
type MarkupNode={ [name:string]:string|MarkupNode[] };
function markupText(markup:string){
 const nodes:MarkupNode[]=new XMLParser({preserveOrder:true,ignoreAttributes:true,processEntities:false,trimValues:false,parseTagValue:false}).parse(markup);
 const text=(children:MarkupNode[]):string=>children.map(node=>Object.entries(node).map(([name,value])=>name==="#text"?String(value):Array.isArray(value)?text(value):"").join("")).join("");
 return text(nodes);
}

test("markup text inspection follows nested nodes without treating attribute values as text",()=>{
 assert.equal(markupText('<div title="not > visible">Before <span>Northstar <strong>Studio</strong></span> after<img alt="not text"/></div>'),"Before Northstar Studio after");
 assert.equal(markupText('<span>&lt;script&gt;fictional&lt;/script&gt;</span>'),"&lt;script&gt;fictional&lt;/script&gt;");
});

test("an app that opens shows only the beating logo and a screen-reader status",()=>{
 const markup=renderToStaticMarkup(createElement(StartLoader,{label:"Loading your workspace"}));
 assert.match(markup,/<div data-app-loader=""><span role="status"><span data-heart=""[^>]*aria-hidden="true"><span data-heart-ring=""><\/span><span data-heart-ring=""><\/span><span data-heart-logo=""/);
 assert.equal((markup.match(/<img\b/g)??[]).length,1);
 assert.ok(decodeURIComponent(markup).includes("/product-mark.svg"));
 assert.match(markup,/<img[^>]*alt=""[^>]*width="84"[^>]*height="84"/);
 assert.match(markup,/<span class="sr-only">Loading your workspace<\/span>/);
 assert.equal(markupText(markup),"Loading your workspace");
 assert.doesNotMatch(markup,/<a\b|<aside\b|<footer\b|<nav\b|data-slot="card|skeleton|accord-brand/);
});

test("a page that loads shows the same logo once, inside its own menu and header",()=>{
 const once=(markup:string)=>assert.equal((markup.match(/data-heart=""/g)??[]).length,1);
 const render=(children:ReturnType<typeof createElement>)=>renderToStaticMarkup(createElement(PathnameContext.Provider,{value:"/settings/contacts"},children));
 assert.match(renderToStaticMarkup(createElement(RouteLoading)),/data-app-loader/);once(renderToStaticMarkup(createElement(ContentLoader)));
 const initial=render(createElement(WorkspaceFrame,{children:"Private content"}));assert.match(initial,/data-app-loader/);once(initial);assert.doesNotMatch(initial,/Private content|app-sidebar|topbar/);
 const shell=render(createElement(Shell,{loading:true,children:"Private content"}));
 assert.match(shell,/<aside/);assert.match(shell,/class="topbar"/);assert.match(shell,/data-page-loader/);once(shell);assert.doesNotMatch(shell,/data-app-loader|skeleton|Private content/);
 for(const markup of [render(createElement(SettingsWorkspace,{section:"contacts"})),render(createElement(Composer,{id:"fictional-envelope"}))]){
  assert.match(markup,/data-page-loader/);assert.match(markup,/role="status"/);once(markup);assert.doesNotMatch(markup,/data-app-loader|skeleton/);
 }
 const section=renderToStaticMarkup(createElement(SettingsPage,{section:"contacts",workspace:{company:{id:"northstar",name:"Northstar Studio"},role:"admin",userId:"fixture-user",envelopes:[],verificationOnly:true,developmentLinks:false}}));
 assert.match(section,/aria-label="Settings navigation"/);assert.match(section,/<h1>Contacts/);assert.match(section,/Loading Contacts/);assert.match(section,/data-page-loader/);once(section);assert.doesNotMatch(section,/data-app-loader|skeleton/);
});

// The overlay library looks for one name inside the other. A match lets a window that closes while it opens vanish at once.
test("no animation name contains another",()=>{
 const names:string[]=[];for(const file of ["motion","style","auth","globals"])postcss.parse(readFileSync(new URL(`../app/${file}.css`,import.meta.url),"utf8")).walkAtRules("keyframes",rule=>{names.push(rule.params);});
 assert.ok(names.length>8);assert.deepEqual(names.flatMap(name=>names.filter(other=>other!==name&&other.includes(name)).map(other=>`${name} is part of ${other}`)),[]);
});

test("the workspace marks one page arrival and one highlight per navigation",()=>{
 const render=(path:string)=>renderToStaticMarkup(createElement(PathnameContext.Provider,{value:path},createElement(Shell,{children:"Page content"})));
 for(const path of ["/","/envelopes","/team","/settings/contacts"]){
  const markup=render(path);assert.equal((markup.match(/data-page-enter=""/g)??[]).length,1);assert.match(markup,/data-page-enter="">Page content/);
  assert.equal((markup.match(/data-slide-mark=""/g)??[]).length,1);assert.equal((markup.match(/<a\b[^>]*aria-current="page"/g)??[]).length,1);
 }
});

test("content placeholders shimmer subtly and stop moving for reduced motion",()=>{
 const markup=renderToStaticMarkup(createElement(PartLoader,{label:"Loading contacts"}));
 assert.match(markup,/role="status"/);assert.match(markup,/sr-only">Loading contacts/);assert.match(markup,/aria-hidden="true"/);assert.doesNotMatch(markup,/animate-pulse|<img/);
 const css=postcss.parse(readFileSync(new URL("../app/style.css",import.meta.url),"utf8"));
 let shimmer=false,reduced=false;
 css.walkRules(".skeleton-shimmer::after",rule=>rule.walkDecls("animation",decl=>{
  if(rule.parent?.type==="root"&&decl.value.includes("content-shimmer"))shimmer=true;
  if(rule.parent?.type==="atrule"&&rule.parent.params.replaceAll(/\s/g,"")==="(prefers-reduced-motion:reduce)"&&decl.value==="none")reduced=true;
 }));
 assert.ok(shimmer);assert.ok(reduced);
});

test("branded loading yields immediately to content and usable workspace errors",()=>{
 const render=(loading:boolean,error?:ApiError)=>renderToStaticMarkup(createElement(PathnameContext.Provider,{value:"/"},createElement(Shell,{loading,error,children:"Private content"})));
 const ready=render(false);
 assert.match(ready,/Private content/);assert.doesNotMatch(ready,/data-app-loader/);
 for(const loading of [true,false]){
  const signedOut=render(loading,new ApiError("Your session ended.","UNAUTHENTICATED",401));
  assert.match(signedOut,/Welcome back/);assert.match(signedOut,/type="password"/);assert.doesNotMatch(signedOut,/Your session ended\.|Check again/);
  const unavailable=render(loading,new ApiError("The database is unavailable.","DATABASE_UNAVAILABLE",503));
  assert.match(unavailable,/The database is unavailable\./);assert.match(unavailable,/>Check again<\/button>/);
  for(const markup of [signedOut,unavailable])assert.doesNotMatch(markup,/workspace-loading|Private content/);
 }
});

test("signed-out workspace opens the sign-in form in place without errors or private content",()=>{
 const workspace:WorkspaceView={company:{id:"fictional-company",name:"Northstar Studio"},role:"admin",userId:"fictional-owner",envelopes:[],verificationOnly:true,developmentLinks:false};
 for(const loading of [true,false])for(const message of ["Sign in to your workspace.","Your session ended."]){
  const markup=renderToStaticMarkup(createElement(PathnameContext.Provider,{value:"/envelopes"},createElement(Shell,{workspace,loading,error:new ApiError(message,"UNAUTHENTICATED",401),children:"Private agreement contents"})));
  assert.match(markup,/<main data-auth-page="">/);assert.equal((markup.match(/data-auth-card=""/g)??[]).length,1);
  assert.match(markup,/<h1 id="auth-title" tabindex="-1">Welcome back<\/h1><p>Sign in to your company workspace\.<\/p>/);assert.equal((markup.match(/<h1\b/g)??[]).length,1);
  assert.match(markup,/<form\b(?=[^>]*data-auth-form="")[^>]*method="post"/);
  assert.match(markup,/<label for="email">Email address<\/label><input id="email" type="email"/);assert.match(markup,/<label for="password">Password<\/label>/);
  assert.match(markup,/<input\b[^>]*id="password" type="password"[^>]*><button type="button" data-auth-reveal="" aria-controls="password" aria-label="Show password"><svg\b/);assert.equal((markup.match(/<svg\b/g)??[]).length,1);
  assert.match(markup,/<button type="button" data-auth-link="">Forgot password\?<\/button>/);
  assert.match(markup,/<button data-action="primary" style="opacity:1" disabled="" aria-busy="false">Sign in<\/button>/);
  assert.match(markup,/<div data-auth-options=""><button type="button" data-action="secondary">Set up a new company<\/button><button type="button" data-action="secondary">Set up staff sign-in<\/button><\/div>/);
  assert.match(markup,/<p data-auth-footer="">Private documents\. Clear evidence\.<\/p>/);
  assert.equal(markup.includes(message),false);
  assert.doesNotMatch(markup,/role="alert"|data-slot="alert|placeholder=|href="\/(?:login|settings)|>Workspace setup<|setup-state|Action needed|Check again|Private agreement contents|Northstar Studio|app-layout|<aside\b|<nav\b/);
 }
});

test("the sign-in page sends signed-in people on to a safe address and leaves links and ended sessions alone",async()=>{
 const active=async()=>({userId:"fixture-user"}),ended=async()=>{throw new Error("Sign in to your workspace.");};
 assert.equal(await signedInDestination({},active),"/");
 assert.equal(await signedInDestination({returnTo:"/team?view=active#people"},active),"/team?view=active#people");
 assert.equal(await signedInDestination({returnTo:"/team"},ended),null);
 for(const link of [{oobCode:"fictional",entry:"setup"},{entry:"setup"},{mode:"verifyEmail",oobCode:"fictional",returnTo:"/team"}])assert.equal(await signedInDestination(link,()=>assert.fail("Links must not check the session")),null);
 for(const outside of [undefined,"","team",["/team","/settings"],"//example.test","/\\example.test","/.//example.test","/\t/example.test","https://example.test/","javascript:alert(1)","/login","/login/?returnTo=/login","/%2e/login","/api/me"])assert.equal(returnPath(outside),"/",String(outside));
});

test("an open envelope is a plain id on the list address and counts read naturally",()=>{
 assert.equal(withEnvelope("https://app.test/envelopes?view=x&tab=activity","one"),"/envelopes?view=x&envelope=one");
 assert.equal(withEnvelope("https://app.test/?envelope=one&tab=activity",null),"/");
 assert.equal(withEnvelopeTab("https://app.test/envelopes?envelope=one","activity"),"/envelopes?envelope=one&tab=activity");
 assert.equal(withEnvelopeTab("https://app.test/envelopes/one?tab=activity","details"),"/envelopes/one");
 for(const [id,expected] of [["one-2","one-2"],["../manage/backup",null],["a/b",null],["a?b",null],["",null]] as const)assert.equal(openEnvelope(new URLSearchParams({envelope:id})),expected);
 assert.equal(openEnvelope(null),null);
 assert.deepEqual([0,1,2].map(count=>counted(count,"page")),["0 pages","1 page","2 pages"]);
});

test("the list address carries filters and step but nothing that can name a client, and ignores values it does not know",()=>{
 const kept={search:"a & b",recipient:"avery@client.test",folder:"Harbor Ltd",tag:"harbor"},filters={...noFilters,...kept,status:"draft",from:"2026-11-01"},href=withFilters("https://app.test/envelopes?envelope=one&tag=old&folder=old&search=old&recipient=old",filters);
 assert.equal(href,"/envelopes?envelope=one&status=draft&from=2026-11-01");assert.deepEqual(listFilters(new URL(href,"https://app.test").searchParams,kept),filters);
 assert.deepEqual(listFilters(new URLSearchParams("search=old&recipient=sam&folder=one&tag=two"),kept),{...noFilters,search:"old",recipient:"sam",folder:"one",tag:"two"});
 assert.equal(withFilters(`https://app.test${href}`,noFilters),"/envelopes?envelope=one");assert.deepEqual(listFilters(null),noFilters);
 assert.deepEqual(listFilters(new URLSearchParams("status=other&visibility=all&from=2026-02-31&to=soon")),noFilters);
 assert.equal(withEnvelopeStep("https://app.test/envelopes?envelope=one","fields"),"/envelopes?envelope=one&step=fields");assert.equal(withEnvelope("https://app.test/envelopes?status=draft&envelope=one&step=fields",null),"/envelopes?status=draft");
 for(const [step,expected] of [["fields","fields"],["toString","details"],["","details"]] as const)assert.equal(envelopeStep(new URLSearchParams({step})),expected);
});

test("dates read one way and fields accept that form, day first or ISO",()=>{
 assert.equal(formatCalendarDay("2026-11-27"),"Nov 27, 2026");assert.equal(formatMinuteUtc("2026-11-27T00:15:09.120Z"),"Nov 27, 2026 at 12:15 AM UTC");assert.equal(formatSecondUtc("2026-11-27T00:15:09.120Z"),"Nov 27, 2026, 00:15:09");
 for(let month=1;month<=12;month++){const day=`2028-${String(month).padStart(2,"0")}-29`;assert.equal(parseCalendarDay(formatCalendarDay(day)),day);}
 for(const text of ["Nov 27, 2026"," november 27 2026 ","27 Nov 2026"," 27 november 2026 ","2026-11-27"])assert.equal(parseCalendarDay(text),"2026-11-27");
 for(const text of ["","31 Feb 2026","Feb 31, 2026","Nov 2026","2026-13-01","11/27/2026","27 Nov","27 Foo 2026"])assert.equal(parseCalendarDay(text),"");
});

test("every screen writes dates through lib/dates",()=>{
 assert.match(formatMinute("2026-12-10T16:48:25.000Z"),/^Dec 1[01], 2026 at \d{1,2}:\d\d [AP]M$/);
 const own=/toLocale(Date|Time)String|DateTimeFormat|to(Date|Time|UTC|GMT)String|(?<!\.size)\.toLocaleString|\{[\w.?!]*(_at|[a-z]At)\}/g;
 for(const old of ["new Date(v.expiresAt).toLocaleString()","date.toLocaleDateString()","<p>{e.created_at}</p>","<p>Expires {view.expiresAt}</p>"])assert.match(old,new RegExp(own.source));
 const found=["app","components","lib"].flatMap(folder=>readdirSync(folder,{recursive:true,encoding:"utf8"}).map(name=>`${folder}/${name}`)).filter(file=>/\.tsx?$/.test(file)&&file!=="lib/dates.ts").flatMap(file=>(readFileSync(file,"utf8").replace(/dateTime=\{[^}]*\}/g,"").match(own)??[]).map(text=>`${file}: ${text}`));
 assert.deepEqual(found,[]);
});

test("non401 workspace errors retain diagnostics, setup guidance and recovery",()=>{
 for(const loading of [true,false])for(const [status,code,message] of [[503,"DATABASE_SETUP_REQUIRED","The database is not connected."],[500,"INTERNAL_ERROR","The server could not load your workspace."],[403,"FORBIDDEN","Access to this workspace was denied."]] as const){
  const markup=renderToStaticMarkup(createElement(PathnameContext.Provider,{value:"/envelopes"},createElement(Shell,{loading,error:new ApiError(message,code,status),children:"Private agreement contents"})));
  assert.match(markup,/class="app-layout"/);assert.match(markup,/class="setup-state"/);assert.match(markup,/lucide-database/);
  assert.ok(markup.includes(code==="DATABASE_SETUP_REQUIRED"?"<h1>Your workspace needs a database</h1>":"<h1>Your workspace couldn’t be opened</h1>"));
  assert.equal(/PostgreSQL/.test(markup),code==="DATABASE_SETUP_REQUIRED","only a missing database is explained as one");
  assert.match(markup,/role="alert"/);assert.match(markup,/>Action needed<\/div>/);assert.ok(markup.includes(message));
  assert.match(markup,/>Check again<\/button>/);
  assert.match(markup,/tell the person who runs this workspace\./);
  assert.doesNotMatch(markup,/Welcome back|data-auth-page|href="\/login"|workspace-loading|Private agreement contents/);
 }
});

test("the loading logo beats slowly and stands still with reduced motion",()=>{
 const css=postcss.parse(readFileSync(new URL("../app/motion.css",import.meta.url),"utf8"));
 const read=(selector:string,parent:"root"|"atrule")=>{const values=new Map<string,string>();css.walkRules(rule=>{if(rule.parent?.type===parent&&rule.selectors.includes(selector))rule.walkDecls(declaration=>{values.set(declaration.prop,declaration.value);});});return values;};
 const screen=read("[data-app-loader]","root"),moving=read("[data-heart-logo]","atrule");
 assert.equal(screen.get("display"),"grid");assert.equal(screen.get("place-items"),"center");assert.equal(screen.get("min-height"),"100dvh");assert.equal(screen.get("background"),"var(--background)");
 assert.equal(read("[data-heart]","root").get("--heart-time"),"3.2s");assert.match(moving.get("animation")??"",/^heart-beat var\(--heart-time\)/);
 // Without the wish for motion nothing moves: every animation of the logo and its rings stands inside this one condition.
 css.walkRules(/data-heart/,rule=>rule.walkDecls(/^animation/,()=>{assert.equal(rule.parent?.type==="atrule"&&rule.parent.params,"(prefers-reduced-motion: no-preference)");}));
 assert.equal(read("[data-heart]","root").has("animation"),false);
});

test("avatar initials use first and last graphemes with safe empty-name fallbacks",()=>{
 const cases=[
  ["  Sam\tJames\nTaylor  ","ST"],["Northstar Studio","NS"],["Prince","P"],
  ["e\u0301lodie durand","ÉD"],["李 雷","李雷"],["𠮷田 太郎","𠮷太"],
  ["👩🏽‍💻 Rivera","👩🏽‍💻R"],["ßmith Johnson","SJ"],
 ];
 const segmenter=new Intl.Segmenter("en",{granularity:"grapheme"});
 for(const [name,expected] of cases){const initials=avatarInitials(name);assert.equal(initials,expected);assert.ok(Array.from(segmenter.segment(initials)).length<=2);}
 for(const nobody of [undefined,null,"","\t\n\u00a0"])assert.equal(avatarInitials(nobody),"");
});
test("avatar colors prefer stable IDs and normalize name fallbacks deterministically",()=>{
 const expected=avatarStyle("user-17","Sam Taylor");
 assert.deepEqual(avatarStyle(" USER-17 ","Renamed Person"),expected);
 assert.deepEqual(avatarStyle(undefined," Élodie   Durand "),avatarStyle("", "e\u0301lodie\tDURAND"));
 assert.deepEqual(avatarStyle("  ","Sam Taylor"),avatarStyle(null,"sam taylor"));
 assert.ok(new Set(Array.from({length:128},(_,index)=>JSON.stringify(avatarStyle(`user-${index}`)))).size>=6);
});
test("letters on avatars and words on soft tints have at least 4.5 to 1 contrast",()=>{
 const luminance=(hex:string)=>{
  const [r,g,b]=hex.slice(1).match(/.{2}/g)!.map(channel=>{const value=parseInt(channel,16)/255;return value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4;});
  return 0.2126*r+0.7152*g+0.0722*b;
 };
 const people=Array.from({length:6},(_,index)=>personColor(index)),pairs=[...AVATAR_PALETTE.flatMap(([top,bottom,ink])=>[[top,ink],[bottom,ink]]),...[...SOFT_PALETTE,...people].map(({background,foreground})=>[background,foreground])];
 for(const [background,foreground] of pairs)assert.ok((luminance(background)+0.05)/(luminance(foreground)+0.05)>=4.5,`${foreground} on ${background}`);
 assert.equal(new Set(people.map(person=>person.avatar)).size,6);
});
test("avatars show two letters, one in a small circle and a person icon for nobody",()=>{
 const render=(props:Parameters<typeof InitialsAvatar>[0])=>renderToStaticMarkup(createElement(InitialsAvatar,props));
 const markup=render({id:"user-17",name:"Sam Taylor"});
 assert.match(markup,/aria-hidden="true"/);assert.match(markup,/>ST<\/span>$/);assert.ok(!markup.includes("user-17"));
 assert.match(render({name:"Sam Taylor",size:"tiny"}),/>S<\/span>$/);assert.match(render({id:"user-17"}),/#cbccd1.*<svg/);
 const sizes=new Map<string,string|undefined>();
 postcss.parse(readFileSync(new URL("../app/style.css",import.meta.url),"utf8")).walkRules(/^\[data-avatar/,rule=>{rule.walkDecls("width",declaration=>{sizes.set(rule.selector,declaration.value);});});
 assert.deepEqual([sizes.get("[data-avatar]"),sizes.get('[data-avatar="small"]'),sizes.get('[data-avatar="tiny"]')],["36px","30px","20px"]);
});

test("document covers remain stable across renders and ordering, with varied decorative illustrations",()=>{
 const ids=Array.from({length:24},(_,index)=>`envelope-${index}`);
 const render=(id:string)=>renderToStaticMarkup(createElement(DocumentCover,{id}));
 const originals=new Map(ids.map(id=>[id,render(id)]));
 for(const id of ids.toReversed())assert.equal(render(id),originals.get(id));
 assert.ok(new Set(originals.values()).size>=6,"Different envelopes should have varied covers");
 for(const markup of originals.values()){
  assert.match(markup,/aria-hidden="true"/);assert.match(markup,/focusable="false"/);
  assert.match(markup,/<svg[^>]*width="48"[^>]*height="52"/);
  assert.doesNotMatch(markup,/<image|<img|href=|url\(/);
 }
});

test("recipient avatars use email identity across envelopes and names when no email is available",()=>{
 const recipient:RecipientView={id:"recipient-first-envelope",name:"Avery Morgan",email:"avery@client.test",routing_order:1,status:"pending"};
 const render=(value:RecipientView)=>renderToStaticMarkup(createElement(RecipientPill,{recipient:value}));
 const colors=(markup:string)=>markup.match(/data-avatar="tiny"[^>]*style="([^"]+)"/)?.[1];
 const original=render(recipient);
 assert.ok(colors(original));assert.match(original,/>A<\/span>/);
 assert.ok(original.includes(recipient.name));assert.ok(!original.includes(recipient.email));
 assert.equal(colors(render({...recipient,id:"recipient-other-envelope",name:"Avery Renamed",email:" AVERY@client.test "})),colors(original));
 assert.equal(colors(render({...recipient,email:"",name:" Avery  Morgan "})),colors(render({...recipient,id:"different-id",email:" ",name:"avery morgan"})));
 assert.match(render({...recipient,email:"",name:""}),/data-avatar="tiny"[^>]*><svg/);
});

test("recipient pills choose one trimmed label, with email and safe blank fallbacks",()=>{
 for(const [value,expected] of [
  [{name:"  Avery Morgan  ",email:" avery@client.test "},"Avery Morgan"],
  [{name:" \t ",email:" avery@client.test "},"avery@client.test"],
  [{name:" ",email:"\n"},"Recipient"],
  [{name:null,email:undefined},"Recipient"],
 ] as const)assert.equal(recipientDisplay(value).label,expected);
 const markup=renderToStaticMarkup(createElement(RecipientPill,{recipient:{id:"r",name:" ",email:" avery@client.test ",routing_order:1,status:"pending"}}));
 assert.match(markup,/<span class="recipient-label">avery@client.test<\/span>/);
 assert.doesNotMatch(markup,/<small|recipient-details/);
});

test("recipient packing fits as many measured pills as two rows allow and reserves exact +N space",()=>{
 const fit=(widths:number[],width:number,more=30)=>packRecipientRows(widths,width,6,()=>more);
 assert.deepEqual(fit([],200),{visibleCount:0,hiddenCount:0,firstRowCount:0});
 assert.deepEqual(fit([90],200),{visibleCount:1,hiddenCount:0,firstRowCount:1});
 assert.deepEqual(fit(Array(6).fill(40),200),{visibleCount:6,hiddenCount:0,firstRowCount:4});
 assert.deepEqual(fit(Array(9).fill(40),200),{visibleCount:7,hiddenCount:2,firstRowCount:4});
 assert.deepEqual(fit(Array(5).fill(70),160),{visibleCount:3,hiddenCount:2,firstRowCount:2});
 assert.deepEqual(fit([500,500,500],180),{visibleCount:1,hiddenCount:2,firstRowCount:1});
 assert.deepEqual(fit([40,40],0),{visibleCount:0,hiddenCount:2,firstRowCount:0});
 // A digit boundary changes the counter width; use the actual hidden count.
 assert.deepEqual(packRecipientRows(Array(12).fill(40),100,6,hidden=>hidden>=10?54:24),{visibleCount:3,hiddenCount:9,firstRowCount:2});
});

test("recipient packing responds to resize and changed font or label measurements",()=>{
 const widths=Array(9).fill(40),fit=(width:number)=>packRecipientRows(widths,width,6,()=>30);
 assert.deepEqual([fit(100).visibleCount,fit(200).visibleCount,fit(400).visibleCount,fit(100).visibleCount],[3,7,9,3]);
 assert.equal(packRecipientRows(Array(9).fill(80),200,6,()=>30).visibleCount,3);
 assert.equal(packRecipientRows([1000],50,6,()=>30).hiddenCount,0);
 // Every recipient is either rendered once or counted in +N, including large lists.
 const large=packRecipientRows(Array(1000).fill(40),200,6,hidden=>String(hidden).length*8+18);
 assert.equal(large.visibleCount+large.hiddenCount,1000);assert.equal(large.visibleCount,7);
});

test("recipient overflow and truncated labels expose accessible buttons without hidden focus targets",()=>{
 const recipients:RecipientView[]=Array.from({length:5},(_,index)=>({id:`recipient-${index}`,name:`Person ${index}`,email:`person${index}@client.test`,routing_order:index+1,status:"pending"}));
 const markup=renderToStaticMarkup(createElement(EnvelopeRecipients,{recipients}));
 // Until browser measurements are available, all recipients have one disclosure.
 assert.match(markup,/<button[^>]*aria-label="Show 5 more recipients"[^>]*aria-haspopup="dialog"[^>]*>\+5<\/button>/);
 const measurements=markup.slice(markup.indexOf('class="recipient-measurements"'));
 assert.match(measurements,/aria-hidden="true" inert=""/);assert.doesNotMatch(measurements,/<button|tabindex|<a\b/);
 const overflow=renderToStaticMarkup(createElement(RecipientOverflowList,{recipients}));
 assert.equal((overflow.match(/<li>/g)??[]).length,5);
 assert.equal((overflow.match(/data-avatar="tiny"/g)??[]).length,5);
 for(const r of recipients){assert.ok(overflow.includes(r.name));assert.ok(!overflow.includes(r.email));}
 const long={...recipients[0],name:"A very long recipient name ".repeat(30)};
 const truncated=renderToStaticMarkup(createElement(TooltipProvider,null,createElement(RecipientPill,{recipient:long,truncated:true})));
 assert.ok(truncated.includes(`aria-label="${long.name.trim()}"`));assert.match(truncated,/aria-haspopup="dialog"/);
 const empty=renderToStaticMarkup(createElement(EnvelopeRecipients,{recipients:[]}));
 assert.match(empty,/Not added/);assert.doesNotMatch(empty,/data-avatar/);
});

test("recipient styles constrain labels and keep muted pills and circular avatars borderless",()=>{
 const rules=new Map<string,Map<string,string>>();
 postcss.parse(readFileSync(new URL("../app/style.css",import.meta.url),"utf8")).walkRules(rule=>{
  const declarations=new Map<string,string>();rule.walkDecls(declaration=>{declarations.set(declaration.prop,declaration.value);});rules.set(rule.selector,declarations);
 });
 for(const [property,value] of [["border","0"],["box-shadow","none"],["background","var(--muted)"],["max-width","min(100%,200px)"]])assert.equal(rules.get(".recipient-pill")?.get(property),value);
 assert.equal(rules.get(".recipient-label")?.get("text-overflow"),"ellipsis");
 assert.equal(rules.get(".recipient-measurements")?.get("position"),"absolute");
});

test("signed-in controls use muted borders, enabled hover and clear focus while errors take precedence",()=>{
 const controls=".content-area :is([data-slot=input],[data-slot=select-trigger],textarea)",rules:postcss.Rule[]=[];
 postcss.parse(readFileSync(new URL("../app/style.css",import.meta.url),"utf8")).walkRules(rule=>{if(rule.selector.startsWith(controls))rules.push(rule);});
 // :where keeps disabled guards weightless; the final error selector wins over hover/focus.
 assert.deepEqual(rules.map(rule=>rule.selector),[
  controls,
  `${controls}:where(:not(:disabled,[aria-disabled=true],[data-disabled],[aria-invalid=true],.border-destructive)):hover`,
  `${controls}:where(:not(:disabled,[aria-disabled=true],[data-disabled])):focus-visible`,
  `${controls}:is([aria-invalid=true],.border-destructive)`,
 ]);
 const declarations=rules.map(rule=>{const values=new Map<string,string>();rule.walkDecls(declaration=>{values.set(declaration.prop,declaration.value);});return values;});
 assert.deepEqual(declarations.map(values=>values.get("border-color")),["var(--input)","var(--field-hover)","var(--field-focus)","var(--destructive)"]);
 assert.equal(declarations[0].get("box-shadow"),"none");
 // Forced colours still draw this outline.
 assert.equal(declarations[2].get("outline"),"2px solid transparent");
 for(const values of declarations)for(const property of ["color","opacity","pointer-events","cursor"])assert.equal(values.has(property),false);
});

test("portalled drawers and confirmations own the card background token outside the workspace shell",()=>{
 const surfaces=[...(["dialog","drawer","menu"] as const).map(variant=>DialogContent({variant})),DialogContent({className:"envelope-confirmation"}),AlertDialogContent({})];
 for(const surface of surfaces){
  assert.ok(surface.type===DialogPortal||surface.type===AlertDialogPortal);
  const content=Children.toArray(surface.props.children).find(child=>isValidElement<{"data-slot"?:string}>(child)&&["dialog-content","alert-dialog-content"].includes(child.props["data-slot"]??""));
  assert.ok(isValidElement<{className:string}>(content));
  assert.ok(content.props.className.split(" ").includes("[--background:var(--card)]"));
  assert.ok(content.props.className.split(" ").includes("bg-background"));
 }
 const globals=postcss.parse(readFileSync(new URL("../app/globals.css",import.meta.url),"utf8")),cards=new Map<string,string>();
 for(const selector of [":root",".dark"])globals.walkRules(selector,rule=>rule.walkDecls("--card",decl=>{cards.set(selector,decl.value);}));
 assert.equal(cards.get(":root"),"#ffffff");assert.ok(cards.get(".dark"));assert.notEqual(cards.get(".dark"),cards.get(":root"));
});

test("a recipient pill keeps its own surface",()=>{
 const css=postcss.parse(readFileSync(new URL("../app/style.css",import.meta.url),"utf8")),surfaces=new Map<string,string>();
 css.walkRules(rule=>{if(rule.parent?.type!=="root")return;rule.walkDecls("background",decl=>{for(const selector of rule.selectors)surfaces.set(selector,decl.value);});});
 assert.equal(surfaces.get(".recipient-pill"),"var(--muted)");
});

test("the panel starts with the workspace, without a box, and ends with the product",()=>{
 const rules=new Map<string,Map<string,string>>();
 postcss.parse(readFileSync(new URL("../app/style.css",import.meta.url),"utf8")).walkRules(rule=>{
  const declarations=new Map<string,string>();rule.walkDecls(declaration=>{declarations.set(declaration.prop,declaration.value);});rules.set(rule.selector,declarations);
 });
 for(const role of ["admin","sender","read-only",""])for(const demo of [false,true])for(const logo of [undefined,"/api/company/logo"]){
  const workspace:WorkspaceView={company:{id:"northstar",name:"Northstar Studio",logo},role,userId:"fixture-user",envelopes:[],verificationOnly:false,developmentLinks:false};
  const markup=renderToStaticMarkup(createElement(PathnameContext.Provider,{value:"/"},createElement(Shell,{workspace,demo,children:"Workspace content"})));
  const home=markup.match(/<a [^>]*class="workspace-home"[^>]*>.*?<\/a>/)?.[0];
  assert.ok(home);assert.equal(markupText(home),logo?"Northstar Studio":"NNorthstar Studio");assert.match(home,/aria-label="Northstar Studio overview"/);
  if(logo)assert.match(home,/<span class="workspace-icon" data-logo="" aria-hidden="true"><img src="\/api\/company\/logo" alt=""/);
  // The product is named once, below the person.
  const panel=markup.slice(markup.indexOf("<aside"),markup.indexOf("</aside>"));assert.equal((panel.match(/>Neander E-Signatures</g)??[]).length,1);assert.ok(panel.indexOf('data-ui="user-menu"')<panel.indexOf('class="sidebar-product"'));
  // The user row is the only menu in the panel.
  assert.deepEqual(markup.match(/<button[^>]*aria-haspopup="menu"/g)?.map(button=>button.match(/data-ui="([^"]*)"/)?.[1]),["user-menu"]);
 }
 assert.equal(rules.get(".workspace-home")?.has("background"),false);
 for(const [property,value] of [["width","28px"],["height","28px"],["border-radius","8px"]])assert.equal(rules.get(".workspace-icon")?.get(property),value);
});

test("signed-in shell keeps readable footer roles, navigation and one conditional email setup notice",()=>{
 const workspace:WorkspaceView={company:{id:"northstar",name:"Northstar Studio"},role:"admin",userId:"administrator",user:{name:"Alex Rivera",email:"alex@accord.test"},envelopes:[],verificationOnly:true,developmentLinks:false};
 const render=(value:WorkspaceView)=>renderToStaticMarkup(createElement(PathnameContext.Provider,{value:"/settings"},createElement(Shell,{workspace:value,children:"Workspace content"})));
 const markup=render(workspace);
 assert.match(markup,/<strong data-account-name="" title="Alex Rivera">Alex Rivera<\/strong><small data-account-role="">Administrator<\/small>/);
 assert.match(markup,/data-ui="avatar"[^>]*>AR<\/span>/);assert.doesNotMatch(markup,/Your workspace/);
 // Without the person the row keeps its place and its menu, and names nobody.
 const nobody=render({...workspace,user:undefined});assert.match(nobody,/data-ui="user-menu"/);assert.doesNotMatch(nobody,/data-account-name|data-account-role|Your workspace/);
 assert.doesNotMatch(markup,/aria-label="Sign out"/);
 assert.match(markup,/<nav aria-label="Main navigation">.*?href="\/team"/);
 assert.match(markup,/aria-current="page"[^>]*class="settings-link active"/);
 assert.equal((markup.match(/class="email-setup-note"/g)??[]).length,1);
 assert.match(markup,/Email delivery is off/);assert.match(markup,/copy each person’s link and pass it on yourself/);assert.match(markup,/href="\/settings\/email-jobs"[^>]*>What to do/);
 assert.doesNotMatch(markup,/Verification mode|Verification workspace|Synthetic records|Live workspace|Email live|workspace-footnote/);
 const enabled=render({...workspace,verificationOnly:false});
 assert.doesNotMatch(enabled,/email-setup-note|Email delivery is off|Email live|delivered by email/);
 for(const [role,label] of [["sender","Sender"],["read-only","Viewer"]])assert.ok(render({...workspace,role}).includes(`<small data-account-role="">${label}</small>`));
});

test("the user row names people without a stored name by their email address",()=>{
 const email="nora.reed@example.test";
 for(const [name,shown,initials] of [["Nora Reed","Nora Reed","NR"],[" ","Nora Reed","NR"],["Nora","Nora","N"]]){const person=personName({name,email});assert.equal(person,shown);assert.equal(avatarInitials(person),initials);}
 assert.equal(personName({name:"",email:"@example.test"}),"@example.test");
});

test("sidebar server render starts expanded with a named native toggle and labeled navigation",()=>{
 const workspace:WorkspaceView={company:{id:"fixture-company",name:"Northstar Studio"},role:"admin",userId:"fixture-user",envelopes:[],verificationOnly:true,developmentLinks:false};
 const markup=renderToStaticMarkup(createElement(PathnameContext.Provider,{value:"/envelopes"},createElement(Shell,{workspace,children:"Workspace content"})));
 assert.match(markup,/data-sidebar-collapsed="false" data-sidebar-ready="false"/);
 assert.match(markup,/<button[^>]*aria-label="Collapse sidebar"[^>]*aria-expanded="true"[^>]*aria-controls="desktop-workspace-navigation"/);
 assert.equal((markup.match(/aria-label="Collapse sidebar"/g)??[]).length,1);
 for(const name of ["Overview","Envelopes 0","Team","Settings &amp; integrations"])assert.ok(markup.includes(`aria-label="${name}"`));
 assert.match(markup,/aria-label="Envelopes 0" aria-current="page"[^>]*href="\/envelopes"/);
 assert.match(markup,/href="\/settings\/email-jobs"/);assert.match(markup,/>Workspace content</);
});

test("logo mark can decorate the expansion control without repeating a brand name",()=>{
 const mark=renderToStaticMarkup(createElement(AccordBrand,{markOnly:true}));
 assert.match(mark,/<span aria-hidden="true"/);assert.match(mark,/class="accord-brand-mark"/);assert.match(mark,/alt=""/);
 assert.doesNotMatch(mark,/accord-brand-name|>Neander E-Signatures<|tabindex|<button|<a\b/);
 assert.match(renderToStaticMarkup(createElement(AccordBrand)),/class="accord-brand-name">Neander E-Signatures<\/span>/);
});

test("all six Settings routes select their own page and the index redirects to Contacts",()=>{
 const pages={contacts:ContactsSettingsPage,branding:BrandingSettingsPage,"email-jobs":EmailJobsSettingsPage,"delivery-log":DeliveryLogSettingsPage,webhook:WebhookSettingsPage,templates:TemplatesSettingsPage};
 assert.deepEqual(settingsSections.map(section=>section.id),Object.keys(pages));
 for(const section of settingsSections){
  assert.equal(pages[section.id]().props.section,section.id);
  assert.equal(settingsHref(section.id),`/settings/${section.id}`);
 }
 assert.throws(()=>SettingsIndex(),error=>error instanceof Error&&"digest" in error&&error.digest==="NEXT_REDIRECT;replace;/settings/contacts;307;");
});

test("Settings navigation shows only permitted destinations with one visible current page",()=>{
 for(const role of ["admin","sender","read-only"]){
  const allowed=settingsSections.filter(section=>canAccessSettingsSection(section.id,role));
  assert.deepEqual(allowed.map(section=>section.id),role==="admin"?settingsSections.map(section=>section.id):["contacts","templates"]);
  for(const selected of allowed){
   const markup=renderToStaticMarkup(createElement(SettingsNavigation,{section:selected.id,role}));
   const links=markup.match(/<a\b[^>]*>.*?<\/a>/g)??[];
   assert.equal(links.length,allowed.length);
   const active=links.filter(link=>link.includes('aria-current="page"'));
   assert.equal(active.length,1);assert.ok(active[0].includes(`href="${settingsHref(selected.id)}"`));
   for(const section of settingsSections)assert.equal(markup.includes(`href="${settingsHref(section.id)}"`),canAccessSettingsSection(section.id,role));
  }
 }
 assert.equal(renderToStaticMarkup(createElement(SettingsNavigation,{section:"contacts",role:""})).includes("<a"),false);
});

test("Settings renders one selected section and denies admin deep links before mounting a section",()=>{
 for(const role of ["admin","sender","read-only"]){
  const workspace:WorkspaceView={company:{id:"northstar",name:"Northstar Studio"},role,userId:"fixture-user",envelopes:[],verificationOnly:true,developmentLinks:false};
  for(const section of settingsSections){
   const markup=renderToStaticMarkup(createElement(SettingsPage,{section:section.id,workspace}));
   assert.equal((markup.match(/<h1>/g)??[]).length,1);
   const mounted=Array.from(markup.matchAll(/data-settings-section="([^"]+)"/g),match=>match[1]);
   if(canAccessSettingsSection(section.id,role)){
    assert.deepEqual(mounted,[section.id]);assert.doesNotMatch(markup,/role="alert"/);
   }else{
    assert.deepEqual(mounted,[]);assert.match(markup,/role="alert"/);assert.match(markup,/don’t have access/);
    assert.doesNotMatch(markup,/Loading|webhook-secret|brand-name|Download recovery export|Bulk send from a template/);
   }
   const shell=renderToStaticMarkup(createElement(PathnameContext.Provider,{value:settingsHref(section.id)},createElement(Shell,{workspace,children:"Settings content"})));
   assert.match(shell,/aria-current="page"[^>]*class="settings-link active"/);
   assert.ok(shell.includes(`<strong>${section.title.replaceAll("&","&amp;")}</strong>`));
   assert.ok(!shell.includes(`<strong>settings/${section.id}</strong>`));
   if(role!=="admin")assert.doesNotMatch(shell,/Setup Guide/);
  }
 }
});

test("Settings loads only the selected page's data and makes no admin requests for other roles",async()=>{
 const endpoints:Record<SettingsSectionId,string[]>={contacts:["/api/manage/contacts"],branding:["/api/manage/settings"],"email-jobs":["/api/manage/settings"],"delivery-log":["/api/manage/deliveries"],webhook:["/api/manage/settings"],templates:["/api/manage/templates","/api/manage/colleagues"]};
 for(const role of ["admin","sender","read-only"]){
  for(const section of settingsSections){
   const requests:string[]=[];
   const request=async<T>(path:string)=>{requests.push(path);return [] as T;};
   if(canAccessSettingsSection(section.id,role)){
    await loadSettingsSection(section.id,role,request);
    assert.deepEqual(requests,endpoints[section.id]);
   }else{
    await assert.rejects(loadSettingsSection(section.id,role,request),/Only company administrators/);
    assert.deepEqual(requests,[]);
   }
  }
 }
});

test("delivery tables show independent accessible empty rows only when their own delivery list is empty",()=>{
 const mail={id:"mail-fixture",envelope_id:null,kind:"signing_invitation",status:"failed",attempts:1,last_error:"Fictional mail failure",created_at:"2026-11-27T00:00:00Z"};
 const webhook={id:"webhook-fixture",envelope_id:"envelope-fixture",event:"envelope.completed",status:"failed",attempts:1,last_error:"Fictional webhook failure",created_at:"2026-11-27T00:00:00Z"};
 for(const hasMail of [false,true])for(const hasWebhooks of [false,true]){
  const log={mail:hasMail?[mail]:[],webhooks:hasWebhooks?[webhook]:[],mailAttempts:[],webhookAttempts:[],runs:[]};
  const markup=renderToStaticMarkup(createElement(SettingsDeliveryLog,{log,role:"admin",busy:false,onRetry:()=>{}}));
  const tables=markup.match(/<table\b[^>]*>[\s\S]*?<\/table>/g)??[];
  assert.equal(tables.length,2);
  for(const [index,populated,message,detail] of [[0,hasMail,"No mail deliveries yet.",mail.last_error],[1,hasWebhooks,"No webhook deliveries yet.",webhook.last_error]] as const){
   const table:string=tables[index];
   const body=table.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/)?.[1];
   assert.ok(body);assert.equal((table.match(/<th\b/g)??[]).length,5);
   assert.equal((body.match(/<tr\b/g)??[]).length,1);
   assert.equal(body.includes(message),!populated);
   if(populated){
    assert.equal((body.match(/<td\b/g)??[]).length,5);assert.ok(body.includes(detail));
    assert.match(body,/>Retry<\/button>/);assert.doesNotMatch(body,/colspan=/i);
   }else{
    assert.match(body,/^<tr\b[^>]*><td\b[^>]*\bcolspan="5"[^>]*>No (mail|webhook) deliveries yet\.<\/td><\/tr>$/i);
    assert.doesNotMatch(body,/<button\b/);
   }
  }
 }
 const loading=renderToStaticMarkup(createElement(SettingsDeliveryLog,{log:undefined,role:"admin",busy:false,onRetry:()=>{}}));
 assert.doesNotMatch(loading,/No (mail|webhook) deliveries yet\./);
});

test("each settings page sends only its own settings, and the secret only when there is a new one",()=>{
 const edits={brandName:"Northstar Legal",brandColor:"#345678",retentionDays:180};
 assert.deepEqual(brandingSettingsPayload(edits),edits);
 assert.deepEqual(webhookSettingsPayload({url:"https://hooks.example.com/updated",secret:""}),{webhookUrl:"https://hooks.example.com/updated"});
 const secret="fictional-unit-secret-with-at-least-32-characters";
 assert.deepEqual(webhookSettingsPayload({url:"https://hooks.example.com/updated",secret}),{webhookUrl:"https://hooks.example.com/updated",webhookSecret:secret});
 assert.deepEqual(webhookSettingsPayload({url:"",secret:""}),{webhookUrl:null});
});

test("drawn signatures and initials retain screen orientation and placement at all page rotations and crop offsets",async t=>{
 for(const rotation of [0,90,180,270])await t.test(`${rotation} degrees`,async()=>{
  const fixture=await signingPdfFixture([rotation],"fictional-agreement",["avery","jordan"]);
  const original=Buffer.from(fixture.bytes);
  const result=await flatten(fixture.bytes,fixture.fields,fixture.values);
  assert.deepEqual(fixture.bytes,original,"flattening preserves original document bytes");
  await assertPdfMatchesScreen(result,fixture.marks);
 });
});
test("raster regression rejects mirrors, rotated, displaced, missing and swapped drawn marks",async t=>{
 const fixture=await signingPdfFixture([0],"fictional-agreement",["avery","jordan"]);
 for(const [name,flipX,flipY] of [["horizontal",true,false],["vertical",false,true],["180 degrees",true,true]] as const)await t.test(name,async()=>{
  const values=Object.fromEntries(fixture.marks.map(mark=>[
   mark.field.id,drawnValue(mark.strokes.map(stroke=>stroke.map(([x,y])=>[flipX?1-x:x,flipY?1-y:y])))
  ]));
  await assert.rejects(assertPdfMatchesScreen(await flatten(fixture.bytes,fixture.fields,values),fixture.marks),/orientation AND absolute placement/);
 });
 await t.test("displaced inside original field",async()=>{
  const fields=fixture.fields.map(field=>({...field,x:field.x+7}));
  await assert.rejects(assertPdfMatchesScreen(await flatten(fixture.bytes,fields,fixture.values),fixture.marks),/orientation AND absolute placement/);
 });
 await t.test("missing initials",async()=>{
  const values={...fixture.values};delete values[fixture.fields[1].id];
  await assert.rejects(assertPdfMatchesScreen(await flatten(fixture.bytes,fixture.fields,values),fixture.marks),/orientation AND absolute placement/);
 });
 await t.test("swapped people",async()=>{
  const values={...fixture.values};
  [values[fixture.fields[0].id],values[fixture.fields[2].id]]=[values[fixture.fields[2].id],values[fixture.fields[0].id]];
  await assert.rejects(assertPdfMatchesScreen(await flatten(fixture.bytes,fixture.fields,values),fixture.marks),/orientation AND absolute placement/);
 });
});
test("typed signatures and initials stay upright and inside their fields at every rotation",async()=>{
 const fixture=await signingPdfFixture([0,90,180,270],"fictional-agreement",["avery","jordan"]);
 const values=Object.fromEntries(fixture.marks.map(mark=>[mark.field.id,mark.field.recipientId==="avery"?(mark.field.type==="signature"?"Avery Morgan":"AM"):(mark.field.type==="signature"?"Jordan Lee":"JL")]));
 await assertTypedPdfMatchesScreen(await flatten(fixture.bytes,fixture.fields,values),fixture.marks,values);
});
test("long typed answers wrap at a readable size inside their field at every rotation",async()=>{
 const answer="Unit 14, Harbour Business Park, 220 Old Quayside Road, Northbridge - deliveries to the rear entrance only, please ring twice";
 for(const rotation of [0,90,180,270]){
  const fixture=await signingPdfFixture([rotation],"fictional-agreement",["avery"]),mark=fixture.marks[0],text={...mark.field,type:"text" as const};
  const items=await pdfTextItems(await flatten(fixture.bytes,[text],{[text.id]:answer}));
  assert.equal(items.map(item=>item.text.trim()).join(" "),answer,`every word is kept at ${rotation} degrees`);
  assert.ok(items.length>1,"the answer uses more than one line");
  for(const item of items){
   assert.ok(item.size>=MIN_TEXT_SIZE-.01,`${item.size} pt is readable`);
   assert.ok(item.x>=mark.rect.x&&item.x+item.width<=mark.rect.x+mark.rect.width+.5,"a line stays between the sides");
   assert.ok(item.baseline-item.size*.75>=mark.rect.y&&item.baseline+item.size*.22<=mark.rect.y+mark.rect.height,"a line stays between top and bottom");
  }
 }
});
test("a typed answer must fit its field at a readable size before it is accepted",()=>{
 const f=field({type:"text",width:160,height:36}),turned=()=>90,long="word ".repeat(60).trim();
 const room=textRoom(long,f);assert.ok(room>60&&room<long.length);
 assert.doesNotThrow(()=>validateValues([f],{[f.id]:long.slice(0,room)}));
 assert.throws(()=>validateValues([f],{[f.id]:long}),/too long for its space/);
 // The displayed width counts, so the same box on a turned page holds a different amount.
 const narrow=field({type:"text",width:12,height:160});
 assert.throws(()=>validateValues([narrow],{[narrow.id]:"Deliver to the rear entrance"}),/too long for its space/);
 assert.doesNotThrow(()=>validateValues([narrow],{[narrow.id]:"Deliver to the rear entrance"},turned));
 // A name or signature is never refused for its length; the person cannot shorten it.
 for(const type of ["name","signature","initials"] as const){const own=field({type,width:12,height:12});assert.doesNotThrow(()=>validateValues([own],{[own.id]:"Wilhelmina Featherstonehaugh"}));}
});
test("text widths match the font of the signed PDF",async()=>{
 const font=await (await PDFDocument.create()).embedFont("Helvetica");
 for(let code=32;code<256;code++){if(code>126&&code<160)continue;const character=String.fromCharCode(code);assert.ok(Math.abs(textWidth(character)-font.widthOfTextAtSize(character,1))<.001,character);}
 for(const character of "\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u20ac")assert.ok(Math.abs(textWidth(character)-font.widthOfTextAtSize(character,1))<.001,character);
 assert.deepEqual(fitText("Avery Morgan",{width:160,height:36}).lines,["Avery Morgan"]);
});
test("a typed signature is written in the signature font, inside its field and still as text",async()=>{
 for(const rotation of [0,90,180,270])for(const text of ["Avery Morgan","AM","Zoë van Dijk","Wilhelmina Featherstonehaugh-Montgomery","“Jo”\u00a0Ångström – 50 €"]){
  const fixture=await signingPdfFixture([rotation],"fictional-agreement",["avery"]),{field:own,rect}=fixture.marks[0],bytes=await flatten(fixture.bytes,[own],{[own.id]:text});
  const [item]=await pdfTextItems(bytes);assert.equal(item.text.replace(/\s+/g," "),text.replace("\u00a0"," "),`${text} at ${rotation} degrees`);
  const pdf=await PDFDocument.load(bytes),fonts=pdf.context.enumerateIndirectObjects().filter(([,value])=>value instanceof PDFDict&&String(value.get(PDFName.of("BaseFont")))==="/MrDeHaviland-Regular");assert.equal(fonts.length,1);
  // What a reader paints, against the box: no ink outside it, and the writing is large enough to read.
  const [page]=await paintedPages(bytes);let left=page.width,right=0,top=page.height,bottom=0;
  for(let y=0;y<page.height;y++)for(let x=0;x<page.width;x++)if(page.data[(y*page.width+x)*4]<170){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
  assert.ok(left>=rect.x&&right<=rect.x+rect.width&&top>=rect.y&&bottom<=rect.y+rect.height,`${text} leaves its box at ${rotation} degrees: ${[left,right,top,bottom]}`);
  const middle=(top+bottom)/2-rect.y-rect.height/2;assert.ok(Math.abs(middle)<=2,`${text} sits ${middle} off the middle`);
 }
});
test("the signature font's numbers cover every character that can be typed",()=>{
 for(let code=32;code<256;code++){const character=String.fromCharCode(code);if(!typable(character)||/\s|\u00ad/.test(character))continue;const line=placeScript(character,{width:200,height:60},36);assert.ok(scriptWidths[scriptCode(character)-32]>0&&line.size>5&&line.size<=36,character);}
 for(const character of "\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u20ac")assert.ok(scriptWidths[scriptCode(character)-32]>0,character);
 assert.ok(placeScript("AM",{width:200,height:60},36).letter>0);assert.equal(placeScript("Al",{width:200,height:60},36).letter,0);
});
test("company setup and staff sessions accept answers after eight seconds",async t=>{
 t.mock.timers.enable({apis:["setTimeout"]});
 let signal:AbortSignal,answer:(response:Response)=>void;
 t.mock.method(globalThis,"fetch",async(_path:string,init:RequestInit)=>{
  signal=init.signal!;
  return new Promise<Response>((resolve,reject)=>{answer=resolve;signal.addEventListener("abort",()=>reject(new DOMException("Stopped","AbortError")));});
 });
 for(const [path,body,result,status] of [
  ["/api/company-setup",{action:"request-link",email:"owner@example.test"},{requested:true},200],
  ["/api/company-setup",{action:"claim",email:"owner@example.test",company:"Fictional company",name:"Fictional owner",password:"Synthetic password!",code:"fictional-code"},{created:true},201],
  ["/api/auth/managed",{idToken:"fictional-token"},{signedIn:true},200],
 ] as const){
  let completed=false;
  const pending=api(path,{method:"POST",body:JSON.stringify(body)}).finally(()=>{completed=true;});
  t.mock.timers.tick(10_000);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(signal!.aborted,false);assert.equal(completed,false);
  answer!(Response.json(result,{status}));assert.deepEqual(await pending,result);
 }
});
test("a silent staff session request still aborts after sixty seconds and explains the timeout",async t=>{
 t.mock.timers.enable({apis:["setTimeout"]});let signal:AbortSignal;
 t.mock.method(globalThis,"fetch",async(_path:string,init:RequestInit)=>{
  signal=init.signal!;
  return new Promise<Response>((_resolve,reject)=>signal.addEventListener("abort",()=>reject(new DOMException("Stopped","AbortError"))));
 });
 const pending=api("/api/auth/managed",{method:"POST",body:JSON.stringify({idToken:"fictional-token"})});
 const failed=assert.rejects(pending,(error:unknown)=>{
  assert.equal((error as ApiError).code,"NO_ANSWER");assert.match(managedSignInError(error),/answer didn.t reach us/);return true;
 });
 t.mock.timers.tick(59_999);assert.equal(signal!.aborted,false);
 t.mock.timers.tick(1);await failed;assert.equal(signal!.aborted,true);
});
test("a wrong sign-in, a lost connection and a turned-off account each say what happened",()=>{
 const said=(code:string)=>managedSignInError(Object.assign(new Error("Firebase: internal detail"),{code}));
 for(const code of ["auth/invalid-credential","auth/wrong-password","auth/user-not-found"])assert.equal(said(code),"The email or password is wrong. Check both and try again.");
 assert.match(said("auth/network-request-failed"),/Check your connection/);assert.match(said("auth/user-disabled"),/turned off/);assert.match(said("auth/something-new"),/Try again in a few minutes/);
});
test("requests and sign-in work without the newest browser features",async t=>{
 const any=Object.getOwnPropertyDescriptor(AbortSignal,"any")!,parse=Object.getOwnPropertyDescriptor(URL,"parse")!;
 t.after(()=>{Object.defineProperty(AbortSignal,"any",any);Object.defineProperty(URL,"parse",parse);});
 Reflect.deleteProperty(AbortSignal,"any");Reflect.deleteProperty(URL,"parse");
 t.mock.method(globalThis,"fetch",async(_path:string,init:RequestInit)=>{
  if(init.method!=="PUT")return Response.json({ready:true});
  return new Promise((_,reject)=>init.signal!.addEventListener("abort",()=>reject(new DOMException("Stopped","AbortError"))));
 });
 const caller=new AbortController();assert.deepEqual(await api("/fixture",{signal:caller.signal}),{ready:true});
 const stopped=assert.rejects(api("/fixture",{method:"PUT",signal:caller.signal}),{name:"AbortError"});caller.abort();await stopped;
 assert.equal(returnPath("/team?view=all"),"/team?view=all");assert.equal(returnPath("//example.test"),"/");
});
test("a file may take as long as it keeps arriving, and stops after a silent minute",async t=>{
 t.mock.timers.enable({apis:["setTimeout"]});const settle=()=>new Promise(resolve=>setImmediate(resolve));
 let send!:ReadableStreamDefaultController<Uint8Array>;
 t.mock.method(globalThis,"fetch",async(_path:string,init:RequestInit)=>{init.signal!.addEventListener("abort",()=>send.error(new DOMException("Stopped","AbortError")));return new Response(new ReadableStream({start(controller){send=controller;}}));});
 const slow=request("/file",{},readFile);await settle();
 for(const part of [1,2,3,4]){t.mock.timers.tick(50_000);send.enqueue(new Uint8Array([part]));await settle();}
 send.close();assert.deepEqual([...new Uint8Array(await slow)],[1,2,3,4]);
 const silent=assert.rejects(request("/file",{},readFile),{code:"NO_ANSWER",message:/taking too long to load/});await settle();send.enqueue(new Uint8Array([1]));await settle();t.mock.timers.tick(60_001);await silent;
});
test("a gateway error without an answer never says a change failed",async t=>{
 let body="",status=502;t.mock.method(globalThis,"fetch",async()=>new Response(body,{status}));
 for(status of [500,502,503,504])for(body of ["","<html>Bad gateway</html>"])await assert.rejects(api("/fixture",{method:"POST"}),{code:"NO_ANSWER",message:/may have been saved/});
 body=JSON.stringify({error:"The provider refused.",code:"PROVIDER"});await assert.rejects(api("/fixture",{method:"POST"}),{code:"PROVIDER",message:"The provider refused."});
 body="";status=502;await assert.rejects(api("/fixture"),{code:"REQUEST_FAILED"});
});
test("the sender's own text is kept in a draft and checked before sending, and a file with nothing else still needs a signer",()=>{
 const own=field({type:"text",height:24,value:""}),problem=(value:string)=>senderTextProblem({...own,value});
 assert.equal(senderTextProblem(field()),null);assert.equal(problem(" "),"Type the text that goes here.");assert.match(problem("Łódź")!,/Western European/);assert.match(problem("word ".repeat(80))!,/too long for its space/);assert.equal(problem("$5,000"),null);
 assert.equal(fieldInput.safeParse({...own,value:"Łódź"}).success,true);assert.equal(fieldInput.safeParse(field({value:"x"})).success,false);assert.equal(fieldInput.safeParse(field({label:"x".repeat(61)})).success,false);assert.equal(fieldInput.parse(field({label:" Job title "})).label,"Job title");
 const file={id:own.documentId,name:"A.pdf",size:1,sha256:"0",geometry:[{x:0,y:0,width:600,height:800,rotation:0}]},draft={...emptyDraft(),documents:[file],fields:[own]},missing=missingFields(draft);
 assert.deepEqual([missing.documents.length,missing.texts],[1,[own]]);assert.deepEqual(missingFields({...draft,fields:[{...own,value:"$5,000"}]}).texts,[]);
 const kept=envelopeDraftPayload({...draft,fields:[{...own,value:"$5 "},field({type:"text",label:" "})]}).fields;assert.equal(kept[0].value,"$5");assert.equal("label" in kept[1]||"value" in kept[1],false);
});
const field=(v:Partial<Field>={}):Field=>({id:randomUUID(),documentId:randomUUID(),recipientId:randomUUID(),type:"signature",page:0,x:10,y:20,width:150,height:35,required:true,...v});
test("SHA-256 is calculated from actual bytes and code verifiers are salted",()=>{
 assert.equal(hash(Buffer.from("abc")),"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
 const a=verifier("testing-code"),b=verifier("testing-code");assert.notEqual(a,b);assert.ok(!a.includes("testing-code"));assert.ok(verifyCode("testing-code",a));assert.ok(!verifyCode("wrong-code",a));assert.ok(!verifyCode("x".repeat(65),a));assert.ok(!verifyCode("code","invalid"));
 const token=newToken();assert.match(token,/^[A-Za-z0-9_-]{43}$/);assert.notEqual(hash(token),token);
});
test("draft schemas preserve two recipient assignments and reject external email / nonfinite geometry",()=>{
 const recipients=[{id:randomUUID(),name:"Avery Morgan",email:"avery@client.test",order:1},{id:randomUUID(),name:"Jordan Lee",email:"jordan@client.test",order:2}];
 const data=draftInput.parse({version:1,title:"Synthetic agreement",routing:"sequential",recipients,fields:[]});assert.equal(data.recipients.length,2);assert.doesNotThrow(()=>draftInput.parse({version:1,title:"Draft",routing:"parallel",recipients:[],fields:[]}));
 assert.throws(()=>recipientInput.parse({...recipients[0],email:"person@example.com"}));assert.throws(()=>recipientInput.parse({...recipients[0],accessCode:"short"}));
 assert.throws(()=>fieldInput.parse(field({x:Infinity})));assert.throws(()=>fieldInput.parse(field({width:0})));assert.throws(()=>fieldInput.parse(field({page:50})));
});
test("canonical bounds honor crop offsets, every rotation and exact edges",()=>{
 for(const rotation of [0,90,180,270]){const p={x:-20,y:30,width:400,height:600,rotation};assert.ok(fieldInside(field({x:-20,y:30,width:400,height:600}),p));assert.ok(!fieldInside(field({x:-21,y:30}),p));assert.ok(!fieldInside(field({x:300,y:30,width:100}),p));assert.ok(!fieldInside(field({x:0,y:620,height:30}),p));}
});
test("required fields, consent-independent values, recipient scope and real dates",()=>{
 const s=field(),c=field({type:"checkbox"}),d=field({type:"date"}),optional=field({type:"text",required:false});
 assert.throws(()=>validateValues([s,c,d],{}));assert.throws(()=>validateValues([s,c],{[s.id]:"Avery",[c.id]:false}));assert.throws(()=>validateValues([s],{[s.id]:" ",foreign:"Jordan"}));assert.throws(()=>validateValues([s],{[s.id]:true}));
 assert.throws(()=>validateValues([d],{[d.id]:"2026-02-30"}));assert.throws(()=>validateValues([d],{[d.id]:"2026-13-01"}));assert.doesNotThrow(()=>validateValues([s,c,d,optional],{[s.id]:"Avery Morgan",[c.id]:true,[d.id]:"2028-02-29"}));
 assert.throws(()=>valuesInput.parse({[s.id]:"Avery\nMorgan"}));assert.throws(()=>valuesInput.parse({[s.id]:"😀"}));
});
test("PDF parser preserves immutable bytes, portrait/landscape, crop origins and rotations",async()=>{
 for(const rotation of [0,90,180,270]){const p=await PDFDocument.create(),page=p.addPage([800,600]);page.setCropBox(30,40,700,500);page.setRotation(degrees(rotation));const bytes=Buffer.from(await p.save()),copy=Buffer.from(bytes),meta=await inspectPdf(bytes);assert.deepEqual(meta.geometry,[{x:30,y:40,width:700,height:500,rotation}]);assert.equal(meta.sha256,hash(bytes));assert.equal(meta.size,bytes.length);assert.deepEqual(bytes,copy);}
 assert.equal((await inspectPdf(await syntheticPdf("Portrait"))).geometry[0].width,595.28);assert.equal((await inspectPdf(await syntheticPdf("Landscape",true))).geometry[0].width,792);
});
test("use the visible part of a page like viewers do; reject malformed, oversized, empty and action-bearing PDFs, including direct nested dictionaries",async()=>{
 await assert.rejects(inspectPdf(Buffer.from("not a PDF")),{code:"PDF_INVALID"});await assert.rejects(inspectPdf(Buffer.alloc(MAX_BYTES+1)),{code:"PDF_INVALID"});
 const p=await PDFDocument.create(),page=p.addPage([600,800]);page.setCropBox(-10,0,600,800);assert.deepEqual((await inspectPdf(await p.save())).geometry,[{x:0,y:0,width:590,height:800,rotation:0}]);page.setCropBox(700,0,600,800);await assert.rejects(inspectPdf(await p.save()),{code:"PDF_INVALID"});
 page.setCropBox(0,0,600,800);p.catalog.set(PDFName.of("Names"),p.context.obj({Nested:{JS:PDFString.of("alert(1)")}}));await assert.rejects(inspectPdf(await p.save()),{code:"PDF_INVALID"});
});
test("reject too many pages and custom units",async()=>{
 const p=await PDFDocument.create(),page=p.addPage([600,800]);page.node.set(PDFName.of("UserUnit"),p.context.obj(2));await assert.rejects(inspectPdf(await p.save()),{code:"PDF_INVALID"});
 const many=await PDFDocument.create();for(let i=0;i<51;i++)many.addPage();await assert.rejects(inspectPdf(await many.save()),{code:"PDF_INVALID"});
});
test("text transforms stay inside canonical rectangles and follow rotated display width",()=>{
 const f={x:30,y:40,width:160,height:36};for(const r of [0,90,180,270]){const t=textPlacement(f,r);assert.equal(t.width,r%180?36:160);assert.equal(t.height,r%180?160:36);for(const [u,v] of [[0,0],[t.width,t.height],[3,5]]){const p=t.point(u,v);assert.ok(p.x>=30&&p.x<=190&&p.y>=40&&p.y<=76);}}
 assert.deepEqual(textPlacement(f,90).point(3,5),{x:185,y:43});assert.deepEqual(textPlacement(f,270).point(3,5),{x:35,y:73});
});
test("flattened output has real PDF content, no interactive fields, and distinct byte hashes",async()=>{
 const original=await syntheticPdf("Synthetic terms"),before=hash(original),f=field({x:48,y:80}),f2=field({type:"checkbox",x:48,y:50,width:20,height:20});
 const out=await flatten(original,[f,f2],{[f.id]:"Avery Morgan",[f2.id]:true});assert.notEqual(hash(out),before);assert.equal(hash(original),before);const pdf=await PDFDocument.load(out);assert.equal(pdf.getPageCount(),1);assert.equal(pdf.getForm().getFields().length,0);const streams=pdf.getPage(0).node.lookup(PDFName.of("Contents"),PDFArray).asArray();
 const content=streams.map(ref=>{const stream=pdf.context.lookup(ref);assert.ok(stream instanceof PDFRawStream);return Buffer.from(decodePDFRawStream(stream).decode()).toString();}).join("\n");
 assert.ok(content.includes("4176657279204D6F7267616E"),"Typed signature is painted into PDF content, not merely metadata");
 assert.ok(!pdf.getPage(0).node.has(PDFName.of("Annots")));
 assert.equal((await inspectPdf(out)).sha256,hash(out));
});
test("flatten removes only empty annotation arrays and preserves real annotations and source bytes",async()=>{
 for(const rotation of [0,90,180,270]) {
  const p=await PDFDocument.create(),empty=p.addPage([600,800]),annotated=p.addPage([600,800]);
  empty.setRotation(degrees(rotation));empty.node.set(PDFName.of("Annots"),p.context.register(p.context.obj([])));
  annotated.node.set(PDFName.of("Annots"),p.context.obj([{Subtype:"Text",Contents:PDFString.of("Preserve this annotation")} ]));
  const original=Buffer.from(await p.save()),copy=Buffer.from(original),f=field({x:48,y:80});
  const out=await flatten(original,[f],{[f.id]:"Avery Morgan"}),pdf=await PDFDocument.load(out);
  assert.ok(!pdf.getPage(0).node.has(PDFName.of("Annots")));
  assert.equal(pdf.getPage(0).getRotation().angle,rotation);
  const annotations=pdf.getPage(1).node.lookup(PDFName.of("Annots"),PDFArray);
  assert.equal(annotations.size(),1);assert.ok(annotations.toString().includes("Preserve this annotation"));
  assert.deepEqual(original,copy);
 }
});
test("bounded HTTP reader rejects excess bytes even without content-length",async()=>{
 const req=new Request("http://localhost/api",{method:"POST",body:"123456789"});await assert.rejects(boundedBody(req,4),{code:"BODY_TOO_LARGE"});
 await assert.rejects(body(new Request("http://localhost/api",{method:"POST",body:"{"})),{code:"JSON_INVALID"});
});
test("mutations reject foreign origins; private downloads expose digest and no-store",()=>{
 const origin=process.env.BETTER_AUTH_URL??"http://localhost:3000";assert.throws(()=>sameOrigin(new Request(origin+"/api",{headers:{origin:"https://attacker.invalid"}})),{code:"ORIGIN_REJECTED",message:`This app only works at ${new URL(origin).origin}. Open it there and try again.`});
 assert.doesNotThrow(()=>sameOrigin(new Request(origin+"/api",{headers:{origin:new URL(origin).origin}})));
 const response=file({bytes:Buffer.from("abc"),sha256:hash("abc"),name:'bad"\r\n.pdf'});assert.equal(response.headers.get("cache-control"),"no-store, private");assert.equal(response.headers.get("x-content-sha256"),hash("abc"));assert.ok(!response.headers.get("content-disposition")?.includes("\r"));
});
test("setup failures and validation errors have actionable HTTP status, never success",async()=>{
 const r=await handled(async()=>{throw new AppError(503,"DATABASE_SETUP_REQUIRED","Attach an isolated development database");});assert.equal(r.status,503);assert.equal((await r.json()).code,"DATABASE_SETUP_REQUIRED");
});

test("missing-database API returns setup failure, not sample dashboard rows",async()=>{
 const saved=process.env.DATABASE_URL;delete process.env.DATABASE_URL;
 try{const {GET}=await import("../app/api/workspace/route");const r=await GET(new Request("http://localhost:3000/api/workspace"));assert.equal(r.status,503);const value=await r.json();assert.equal(value.code,"DATABASE_SETUP_REQUIRED");assert.ok(!("envelopes" in value));}finally{if(saved===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=saved;}
});
test("loopback origin aliases are trusted only outside production; foreign origins never",()=>{
 assert.deepEqual(trustedOrigins("http://localhost:3000","production"),["http://localhost:3000"]);
 assert.equal(originTrusted("http://127.0.0.1:3000","http://localhost:3000","production"),false);
 for(const alias of ["http://localhost:3000","http://127.0.0.1:3000","http://[::1]:3000"]) assert.equal(originTrusted(alias,"http://localhost:3000","development"),true);
 assert.equal(originTrusted("http://localhost:3000","http://127.0.0.1:3000","test"),true);
 assert.equal(originTrusted("http://127.0.0.1:3001","http://localhost:3000","development"),false);
 assert.equal(originTrusted("https://127.0.0.1:3000","http://localhost:3000","development"),false);
 assert.equal(originTrusted("https://attacker.invalid","http://localhost:3000","development"),false);
 assert.equal(originTrusted(null,"http://localhost:3000","development"),false);
 assert.deepEqual(trustedOrigins("https://esign.example.com","development"),["https://esign.example.com"]);
});
test("status filter options use sentence-case labels, and one or several of them filter the list and the CSV file",()=>{
 assert.deepEqual(statusFilterOptions,[
  {value:"draft",label:"Draft"},{value:"sent",label:"Sent"},
  {value:"viewed",label:"Viewed"},{value:"part-signed",label:"Part signed"},{value:"completed",label:"Completed"},
  {value:"declined",label:"Declined"},{value:"voided",label:"Voided"},{value:"expired",label:"Expired"},
 ]);
 for(const {value:state} of statusFilterOptions){
  const e={title:"Supplier NDA",owner_name:"Sam",state,folder:"",tags:[],created_at:"2026-11-10T09:00:00Z"};
  for(const {value:status} of statusFilterOptions)assert.equal(envelopeFilter({status})(e),status===state);
  assert.equal(envelopeFilter({status:"all"})(e),true);assert.equal(envelopeFilter({status:"draft,part-signed"})(e),["draft","part-signed"].includes(state));
 }
 // The address keeps the order of the list, and only statuses the list knows.
 const read=(status:string)=>listFilters(new URLSearchParams({status})).status;
 assert.deepEqual(["sent,draft","draft,other,draft","other",statusFilterOptions.map(option=>option.value).reverse().join(",")].map(read),["draft,sent","draft","all",statusFilterOptions.map(option=>option.value).join(",")]);
});

test("status export filters treat 'all' as unset and match recipients like the dashboard",()=>{
 const e={title:"Supplier NDA",owner_name:"Sam",state:"sent",folder:"",tags:[],created_at:"2026-11-10T09:00:00Z",recipients:[{name:"Avery Morgan",email:"avery@client.test"}]};
 assert.equal(envelopeFilter({recipient:"all",status:"all",folder:"all",tag:"all",search:""})(e),true);
 assert.equal(envelopeFilter({recipient:"AVERY@client"})(e),true);
 assert.equal(envelopeFilter({recipient:"morgan"})(e),true);
 assert.equal(envelopeFilter({recipient:"other@client.test"})(e),false);
 assert.equal(envelopeFilter({from:"2026-11-11"})(e),false);
 assert.equal(envelopeFilter({from:"2026-11-01",to:"2026-11-10"})(e),true);
});
test("drawn signatures require complete strokes and drawing-compatible fields",()=>{
 assert.deepEqual(parseDrawing(DRAW_PREFIX+JSON.stringify([[[0.1,0.5],[0.3,0.4]]])),[[[0.1,0.5],[0.3,0.4]]]);
 assert.throws(()=>parseDrawing(DRAW_PREFIX+JSON.stringify([[[0.1,0.5]]])));
 const fields:Field[]=[{id:"text",documentId:"d",recipientId:"r",type:"text",page:0,x:10,y:10,width:100,height:20,required:true}];
 assert.throws(()=>validateValues(fields,{text:DRAW_PREFIX+JSON.stringify([[[0.1,0.5],[0.3,0.4]]])}),/Drawings are only valid for signatures and initials/);
});

test("health stays available while the first publisher is pending",async()=>{
 const {publisherEmail}=await import("../server/publisher");
 const previous=process.env;
 process.env={...previous};
 delete process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL;
 delete process.env.NEANDER_PREVIEW_ACCOUNT_LINK_HELPER;
 try{
  await assert.rejects(publisherEmail,{status:503,code:"PUBLISHER_UNAVAILABLE"});
  const {GET}=await import("../app/api/health/route");assert.equal(GET().status,200);
 }finally{process.env=previous;}
});

test("published first publisher requires the mounted app-pass adapter", async t => {
  const { publisherEmail } = await import("../server/publisher");
  const env = process.env;
  process.env = { ...env };
  t.after(() => { process.env = env; });
  const origin = "https://runtime.example.test";
  const endpoint = `${origin}/cloud/auth/first-publisher`;
  const owner = "owner@example.test";
  const unavailable = { status: 503, code: "PUBLISHER_UNAVAILABLE" };
  Object.assign(process.env, {
    NEANDER_AUTH_FIRST_PUBLISHER_URL: endpoint,
    NEANDER_PUBLISHED_RUNTIME_URL: origin,
  });

  const fetchPublisher = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected publisher fetch"); });
  let adapterResponse = () => Response.json({ email: owner });
  let adapterMounted = true;
  const requestFirstPublisher = t.mock.fn(async () => adapterResponse());
  const originalRequire = Module.prototype.require;
  const requireAdapter = t.mock.fn(() => {
    if (!adapterMounted) throw new Error("Fixture mount missing");
    return { requestFirstPublisher };
  });
  t.mock.method(Module.prototype, "require", function (this: Module, name: string) {
    if (this.filename === "/run/secrets/package.json" && name === "./publisher.cjs") return requireAdapter();
    return originalRequire.call(this, name);
  });

  process.env.NEANDER_AUTH_CREDENTIAL_MODE = "app-pass";
  assert.equal(await publisherEmail(), owner);
  assert.equal(requestFirstPublisher.mock.callCount(), 1);
  for (const badEndpoint of [
    "http://runtime.example.test/cloud/auth/first-publisher",
    "https://other.example.test/cloud/auth/first-publisher",
    `${origin}/cloud/auth/account-link`, `${endpoint}?unexpected=1`,
  ]) {
    process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL = badEndpoint;
    await assert.rejects(publisherEmail, unavailable);
  }
  process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL = endpoint;
  delete process.env.NEANDER_PUBLISHED_RUNTIME_URL;
  await assert.rejects(publisherEmail, unavailable);
  process.env.NEANDER_PUBLISHED_RUNTIME_URL = origin;
  assert.equal(requireAdapter.mock.callCount(), 1);

  adapterMounted = false;
  await assert.rejects(publisherEmail, unavailable);
  adapterMounted = true;
  adapterResponse = () => { throw new Error("Fixture adapter failure"); };
  await assert.rejects(publisherEmail, unavailable);
  adapterResponse = () => new Response(null, { status: 409 });
  await assert.rejects(publisherEmail, { status: 409, code: "PUBLISHER_REQUIRED" });
  adapterResponse = () => new Response(null, { status: 401 });
  await assert.rejects(publisherEmail, unavailable);
  adapterResponse = () => Response.json({ email: "" });
  await assert.rejects(publisherEmail, unavailable);
  adapterResponse = () => new Response("invalid JSON");
  await assert.rejects(publisherEmail, unavailable);
  const adapterLoads = requireAdapter.mock.callCount();
  for (const mode of [undefined, "", "unexpected", "google-id-token"]) {
    if (mode === undefined) delete process.env.NEANDER_AUTH_CREDENTIAL_MODE;
    else process.env.NEANDER_AUTH_CREDENTIAL_MODE = mode;
    await assert.rejects(publisherEmail, unavailable);
  }
  assert.equal(requireAdapter.mock.callCount(), adapterLoads);
  assert.equal(fetchPublisher.mock.callCount(), 0);
});

test("managed Preview looks up its owner through the mounted helper", async t => {
  const { publisherEmail } = await import("../server/publisher");
  const env = process.env;
  process.env = { ...env };
  t.after(() => { process.env = env; });
  const path = "/run/secrets/preview-owner-fixture.cjs";
  const owner = "preview-owner@example.test";
  const unavailable = { status: 503, code: "PUBLISHER_UNAVAILABLE" };
  delete process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL;
  process.env.NEANDER_PREVIEW_ACCOUNT_LINK_HELPER = path;
  let result: unknown = owner;
  let mounted = true;
  const requestPreviewOwner = t.mock.fn(async () => result);
  const originalRequire = Module.prototype.require;
  t.mock.method(Module.prototype, "require", function (this: Module, name: string) {
    if (this.filename === "/run/secrets/package.json" && name === path) {
      if (!mounted) throw new Error("Fixture mount missing");
      return { requestPreviewOwner };
    }
    return originalRequire.call(this, name);
  });
  assert.equal(await publisherEmail(), owner);
  result = null;
  await assert.rejects(publisherEmail, { status: 403, code: "PUBLISHER_MISMATCH" });
  result = "";
  await assert.rejects(publisherEmail, unavailable);
  mounted = false;
  await assert.rejects(publisherEmail, unavailable);

  process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL = "https://runtime.example.test/cloud/auth/first-publisher";
  process.env.NEANDER_AUTH_CREDENTIAL_MODE = "google-id-token";
  mounted = true;
  result = owner;
  await assert.rejects(publisherEmail, unavailable);
  assert.equal(requestPreviewOwner.mock.callCount(), 3);
});

test("first publisher can use the isolated loopback Auth emulator fixture", async t => {
  const { publisherEmail } = await import("../server/publisher");
  const env = process.env;
  process.env = {
    ...env,
    NEANDER_AUTH_FIRST_PUBLISHER_URL: "http://127.0.0.1:8081/cloud/auth/first-publisher",
    NEANDER_AUTH_API_KEY: "fixture-key",
    NEANDER_AUTH_DOMAIN: "demo-accord.firebaseapp.com",
    NEANDER_AUTH_PROJECT_ID: "demo-accord",
    NEANDER_AUTH_TENANT_ID: "fixture-tenant",
    FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
    ACCORD_TEST_AUTH_EMULATOR_URL: "http://127.0.0.1:9099",
    BETTER_AUTH_URL: "http://localhost:3000",
  };
  t.after(() => { process.env = env; });
  delete process.env.NEANDER_AUTH_CREDENTIAL_MODE;
  delete process.env.NEANDER_PUBLISHED_RUNTIME_URL;
  const owner = "emulated-owner@example.test";
  const fetchFixture = t.mock.method(globalThis, "fetch", async (input: URL, options: RequestInit) => {
    const request = new Request(input, options);
    assert.equal(request.url, process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL);
    assert.equal(request.method, "POST");
    assert.equal(request.redirect, "error");
    assert.equal(request.headers.has("authorization"), false);
    return Response.json({ email: owner });
  });
  assert.equal(await publisherEmail(), owner);
  process.env.NEANDER_PUBLISHED_RUNTIME_URL = "https://runtime.example.test";
  await assert.rejects(publisherEmail, { status: 503, code: "PUBLISHER_UNAVAILABLE" });
  assert.equal(fetchFixture.mock.callCount(), 1);
});

test("SES uses the bound sender and configuration set and classifies definite and uncertain outcomes",async()=>{
 const {providerSend}=await import("../server/managed-mail");
 const old={...process.env};
 const message={email:"signer@example.com",subject:"Please sign",text:"Plain",html:"<p>Html</p>"};
 const reject=(name:string)=>async()=>{throw Object.assign(new Error("SES fixture"),{name});};
 try{
  Object.assign(process.env,{AWS_REGION:"ap-south-1",NEANDER_EMAIL_FROM:"accord@example.com",AWS_SES_CONFIGURATION_SET:"isolated-accord"});
  const receipt=await providerSend(message,async command=>{
   assert.equal(command.input.FromEmailAddress,"accord@example.com");
   assert.equal(command.input.ConfigurationSetName,"isolated-accord");
   assert.deepEqual(command.input.Destination?.ToAddresses,[message.email]);
   assert.equal(command.input.Content?.Simple?.Body?.Html?.Data,message.html);
   return {MessageId:"fixture-id"};
  });
  assert.equal(receipt.status,"provider_accepted");assert.equal(receipt.providerId,"fixture-id");
  assert.equal((await providerSend(message,reject("TooManyRequestsException"))).status,"retry");
  assert.equal((await providerSend(message,reject("MessageRejected"))).status,"failed");
  assert.equal((await providerSend(message,reject("TimeoutError"))).status,"uncertain");
  assert.equal((await providerSend({...message,email:"synthetic@client.test"},reject("Error"))).status,"qa_blocked");
  delete process.env.AWS_SES_CONFIGURATION_SET;
  assert.equal((await providerSend(message,reject("Error"))).status,"not_configured");
 }finally{for(const name of Object.keys(process.env))if(!(name in old))delete process.env[name];Object.assign(process.env,old);}
});

test('DOCX conversion keeps tables and explicit page breaks', async () => {
  const { zipSync, strToU8 } = await import('fflate');
  const { convertDocx } = await import('../server/docx');
  const { PDFDocument } = await import('pdf-lib');
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const p = (t: string, style = '') => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t>${t}</w:t></w:r></w:p>`;
  const cell = (t: string) => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`;
  const doc = `<?xml version="1.0"?><w:document ${W}><w:body>${p('Services agreement', 'Heading1')}${p('Fees &amp; term — see table')}<w:tbl><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="6000"/></w:tblGrid><w:tr>${cell('Item')}${cell('Amount')}</w:tr><w:tr>${cell('Consulting')}${cell('EUR 1,000 per month')}</w:tr></w:tbl><w:p><w:r><w:br w:type="page"/></w:r></w:p>${p('Signature page')}<w:sectPr/></w:body></w:document>`;
  const bytes = Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8(doc) }));
  const out = await convertDocx(bytes);
  assert.equal(out!.converter, 'bounded-docx-layout-v3');
  const pdf = await PDFDocument.load(out!.bytes);
  assert.equal(pdf.getPageCount(), 2, 'the explicit page break starts page 2');
  const page1 = pdf.getPage(0).node.Contents();
  const streams = page1 && 'asArray' in (page1 as any) ? (page1 as any).asArray().map((r: any) => pdf.context.lookup(r)) : [page1];
  const ops = streams.map((st: any) => Buffer.from(st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getContents()).toString('latin1')).join('\n');
  assert.ok((ops.match(/\nh\nS\n/g) ?? []).length >= 4, 'one stroked border per table cell (2x2 table)');
  assert.ok(/166\.4\d* 21 l/.test(ops) && /332\.8\d* 21 l/.test(ops), 'column widths follow the document grid (1:2)');
});

test('transactional email template: product heading, action button and plain-text fallback', async () => {
  const { renderEmail } = await import('../server/email-template');
  const m = renderEmail({ kind: 'signing_request', subject: 'Signature requested: NDA <draft>', text: 'Review and sign NDA: https://example.com/sign/abc', company: 'Acme Demo Ltd', brandColor: '#123456' });
  assert.match(m.html, /E-Signatures/); assert.match(m.html, /Signature requested/);
  assert.match(m.html, /<a href="https:\/\/example.com\/sign\/abc"[^>]*>Review and sign<\/a>/);
  assert.ok(m.html.includes('NDA &lt;draft&gt;') && !m.html.includes('<draft>'), 'subject is escaped');
  assert.match(m.html, /#123456/); assert.match(m.html, /on behalf of Acme Demo Ltd/);
  assert.match(m.text, /^Acme Demo Ltd\n/); assert.match(m.text, /Review and sign: https:\/\/example.com\/sign\/abc/);
  assert.ok(!/<(a|html|table|p)[\s>]/.test(m.text), 'plain text has no HTML markup');
  assert.doesNotMatch(m.html + m.text, /Neander(?! E-Signatures)|Team eSignature|DocuSign/i);
  // The company stands at the top with its logo, which has a web address: mail programs leave out one written into the email.
  const logo = (address: string) => renderEmail({ kind: 'signing_request', subject: 'S', text: 'T', company: 'Acme & Co', logo: address }).html;
  assert.match(logo('https://example.com/api/logo/1?v=2'), /<img src="https:\/\/example.com\/api\/logo\/1\?v=2"[^>]*>\s*<div[^>]*>Acme &amp; Co<\/div>/);
  assert.doesNotMatch(logo('data:image/png;base64,AAAA'), /<img/);
  // A reminder preserves the original message body and uses its own heading.
  const r = renderEmail({ kind: 'reminder', subject: 'Reminder: Signature requested: NDA', text: 'Review and sign NDA: https://example.com/sign/abc' });
  assert.equal((r.html.match(/NDA/g) ?? []).length, 2, 'title appears in <title> and once in the body');
  assert.doesNotMatch(r.text, /Signature requested/);
  const n = renderEmail({ kind: 'sender_notification', subject: 'Envelope voided: NDA', text: '"NDA" is now voided. The activity record keeps every step. View the envelope: https://example.com/envelopes/1' });
  assert.match(n.text, /keeps every step\. View the envelope\n\nView envelope: https:/);
  assert.match(n.html, /keeps every step\. View the envelope/);
  const c = renderEmail({ kind: 'completion_copy', subject: 'Completed documents: NDA', text: 'Download your completed PDFs and receipt: https://example.com/complete/1' });
  assert.match(c.text, /\nNDA\nDownload your completed PDFs and receipt\n/);
});

test('email preserves workflow URLs, authored details and expiry for new and persisted payloads', async () => {
  const { renderEmail } = await import('../server/email-template');
  const actionUrl = 'https://accord.example.com/sign/fixture';
  const title = 'Résumé <review> & 海外 https://example.org/reference';
  const text = `Review and sign ${title}: ${actionUrl}`;
  for (const link of [actionUrl, undefined]) {
    const message = renderEmail({
      kind: 'signing_request', subject: `Signature requested: ${title}`, text,
      actionUrl: link, company: 'Juniper & Co. <Fictional>', brandColor: '#ffffff',
    });
    assert.match(message.html, /href="https:\/\/accord\.example\.com\/sign\/fixture"/);
    assert.doesNotMatch(message.html, /href="https:\/\/example\.org/);
    assert.match(message.html, /Résumé &lt;review&gt; &amp; 海外 https:\/\/example\.org\/reference/);
    assert.match(message.html, /data-email-preview[^>]*>Signature requested · Juniper &amp; Co\. &lt;Fictional&gt;/);
    assert.match(message.html, /background:#ffffff;color:#000000;border:1px solid #000000/);
    assert.match(message.html, /overflow-wrap:anywhere/);
    assert.ok(message.text.includes(`Review and sign ${title}`));
    assert.ok(message.text.includes(`Review and sign: ${actionUrl}`));
  }
  for (const [kind, body, verb, route, expiry] of [
    ['staff_invite', 'You have been invited to send and manage documents for signature. Accept your invitation within 7 days', 'Accept invitation', 'invite', '7 days'],
    ['external_completion_copy', 'The signed PDFs are ready. Download within 30 days', 'Download PDFs', 'complete', '30 days'],
    ['signing_start_verification', 'Confirm your email within 15 minutes', 'Continue to signing', 'start/verify', '15 minutes'],
  ]) {
    const url = `https://accord.example.com/${route}/fixture`;
    const message = renderEmail({ kind, subject: 'Fictional Accord message', text: `${body}: ${url}`, actionUrl: url });
    assert.ok(message.html.includes(body) && message.text.includes(body));
    assert.ok(message.html.includes(expiry) && message.text.includes(expiry));
    assert.ok(message.html.includes(`href="${url}"`) && message.text.includes(`${verb}: ${url}`));
  }
  const explicit = renderEmail({ kind: 'signing_request', subject: 'Fictional', text: `Reference: https://example.org/reading`, actionUrl });
  assert.ok(explicit.html.includes(`href="${actionUrl}"`));
  assert.ok(explicit.text.includes('Reference: https://example.org/reading'));
  const nonWeb = renderEmail({ kind: 'signing_request', subject: 'Fictional', text, actionUrl: 'mailto:someone@example.com' });
  assert.doesNotMatch(nonWeb.html, /href=/);
});

test('webhook DNS pinning answers both lookup call styles (ES-15)', async () => {
  const { pinnedLookup } = await import('../server/automation');
  const lookup = pinnedLookup({ address: '93.184.216.34', family: 4 });
  const all = await new Promise<any>(r => lookup('example.com', { all: true }, (_e: any, v: any) => r(v)));
  assert.deepEqual(all, [{ address: '93.184.216.34', family: 4 }]);
  const one = await new Promise<any[]>(r => lookup('example.com', {}, (_e: any, a: any, f: any) => r([a, f])));
  assert.deepEqual(one, ['93.184.216.34', 4]);
});

test('DOCX conversion keeps spaces between runs, merged-cell widths, list markers and accents', async () => {
  const { zipSync, strToU8 } = await import('fflate');
  const { convertDocx } = await import('../server/docx');
  const { PDFDocument } = await import('pdf-lib');
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const run = (t: string, rPr = '') => `<w:r>${rPr}<w:t xml:space="preserve">${t}</w:t></w:r>`;
  const listP = (t: string, numId: number, ilvl = 0) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr></w:pPr>${run(t)}</w:p>`;
  const cell = (t: string, span = 1) => `<w:tc>${span > 1 ? `<w:tcPr><w:gridSpan w:val="${span}"/></w:tcPr>` : ''}<w:p>${run(t)}</w:p></w:tc>`;
  const numbering = `<?xml version="1.0"?><w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="(%2)"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="\uf0b7"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
  const doc = `<?xml version="1.0"?><w:document ${W}><w:body>
    <w:p>${run('Bold', '<w:rPr><w:b/></w:rPr>')}${run(' ')}${run('and italic')}</w:p>
    ${listP('Scope', 1)}${listP('Fees', 1)}${listP('Late fees', 1, 1)}${listP('Term', 1)}${listP('Point', 2)}
    <w:p>${run('Caf\u00e9 d\u00e9j\u00e0 vu \u20ac 5')}</w:p>
    <w:tbl><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid><w:tr>${cell('Merged', 2)}${cell('C3')}</w:tr><w:tr>${cell('A')}${cell('B')}${cell('C')}</w:tr></w:tbl>
  </w:body></w:document>`.replace(/\\u([0-9a-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  const bytes = Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8(doc), 'word/numbering.xml': strToU8(numbering) }));
  const out = await convertDocx(bytes);
  const pdf = await PDFDocument.load(out!.bytes);
  const page = pdf.getPage(0).node.Contents();
  const streams = page && 'asArray' in (page as any) ? (page as any).asArray().map((r: any) => pdf.context.lookup(r)) : [page];
  const ops = streams.map((st: any) => Buffer.from(st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getContents()).toString('latin1')).join('\n');
  const shown = [...ops.matchAll(/<([0-9A-F]+)> Tj/g)].map(m => Buffer.from(m[1], 'hex').toString('latin1'));
  assert.ok(shown.includes('Bold and italic'), 'the space-only run between two runs is kept');
  for (const t of ['1.', 'Scope', '2.', 'Fees', '(a)', 'Late fees', '3.', 'Term', '\x95', 'Point']) assert.ok(shown.includes(t), `list marker or item ${JSON.stringify(t)} drawn`);
  assert.ok(shown.includes('Caf\xe9 d\xe9j\xe0 vu \x80 5'), 'Western European characters are encoded, not refused');
  assert.ok(/\n332\.85\d* 21 l/.test(ops), 'the merged cell spans two of three equal columns (2/3 of 499.28 pt)');
  assert.ok(/ 380\.85\d* [\d.]+ cm/.test(ops), 'the third cell starts right after the merged cell');
  const greek = Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8(`<?xml version="1.0"?><w:document ${W}><w:body><w:p>${run('\u03a9mega')}</w:p></w:body></w:document>`.replace(/\\u([0-9a-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))) }));
  await assert.rejects(convertDocx(greek), /DOCX_INVALID|cannot be safely converted/, 'other scripts are refused, never silently dropped');
});

test('DOCX renderer rejects invalid list starts, overrides and advancing past the counter limit', async () => {
  const { zipSync, strToU8 } = await import('fflate');
  const { renderDocx } = await import('../server/docx-render');
  const paragraph = '<w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Fixture</w:t></w:r></w:p>';
  const fixture = (start: string, override = '', count = 1) => zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'word/document.xml': strToU8(`<w:document><w:body>${paragraph.repeat(count)}</w:body></w:document>`),
    'word/numbering.xml': strToU8(`<w:numbering>
      <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="${start}"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>
      <w:num w:numId="1"><w:abstractNumId w:val="0"/>${override}</w:num>
    </w:numbering>`),
  });
  await assert.rejects(renderDocx(fixture('1.5')), /Invalid DOCX list counter/);
  await assert.rejects(renderDocx(fixture('1', '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="100001"/></w:lvlOverride>')), /Invalid DOCX list counter/);
  await assert.rejects(renderDocx(fixture('100000', '', 2)), /Invalid DOCX list counter/);
});

test('DOCX renderer counts padded grid positions across tables before PDF generation', async () => {
  const { zipSync, strToU8 } = await import('fflate');
  const { renderDocx } = await import('../server/docx-render');
  const fixture = (tables: string) => zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'word/document.xml': strToU8(`<w:document><w:body>${tables}</w:body></w:document>`),
  });
  const cell = '<w:p><w:r><w:t>A</w:t></w:r></w:p>';
  const firstRow = `<w:tr><w:tc><w:tcPr><w:gridSpan w:val="64"/></w:tcPr>${cell}</w:tc></w:tr>`;
  const shortRow = `<w:tr><w:tc>${cell}</w:tc></w:tr>`;
  await assert.rejects(renderDocx(fixture(`<w:tbl>${firstRow.replace('64', '1.5')}</w:tbl>`)), /Invalid DOCX table span/);
  const table = `<w:tbl>${firstRow}${shortRow.repeat(79)}</w:tbl>`;
  // Each table has 80 real cells and 5,120 grid positions including padding.
  await assert.rejects(renderDocx(fixture(table.repeat(2))), /DOCX layout limit/);
});

test('DOCX worker deadlines release conversion capacity', async () => {
  const { createDocxConverter } = await import('../server/docx');
  const stalled = new URL('data:text/javascript,setInterval(() => {}, 1000)');
  let started = 0;
  const convert = createDocxConverter(() => { started++; return stalled; }, 100);
  const fixture = Buffer.from('504b0304', 'hex');
  const first = assert.rejects(convert(fixture), { code: 'DOCX_INVALID' });
  const second = assert.rejects(convert(fixture), { code: 'DOCX_INVALID' });
  await assert.rejects(convert(fixture), { code: 'DOCX_BUSY' });
  assert.equal(started, 2);
  await Promise.all([first, second]);
  await assert.rejects(convert(fixture), { code: 'DOCX_INVALID' });
  assert.equal(started, 3);
});

test('typed signing values accept Western European characters and refuse other scripts', async () => {
  const { valuesInput } = await import('../lib/model');
  assert.ok(valuesInput.safeParse({ name: 'Jos\u00e9 Garc\u00eda', text: 'Niccol\u00f2 \u2013 \u20ac 1.000' }).success, 'accented names and euro sign are accepted');
  assert.equal(valuesInput.safeParse({ name: '\u0391\u03bb\u03ad\u03be\u03b1\u03bd\u03b4\u03c1\u03bf\u03c2' }).success, false, 'Greek is refused because the PDF fonts cannot draw it');
});

test("visibility filter separates active, archived and deleted envelopes (list and CSV export)", () => {
  const base = { created_at: "2026-11-20T10:00:00.000Z", title: "T", owner_name: "O", recipients: [], state: "voided", folder: "", tags: [] };
  const active = { ...base, archived_at: null, deleted_at: null };
  const archived = { ...base, archived_at: "2026-11-21T19:42:50.503Z", deleted_at: null };
  const deleted = { ...base, archived_at: "2026-11-21T19:42:50.503Z", deleted_at: "2026-11-22T00:00:00.000Z" };
  for (const v of [undefined, "active"] as const) {
    assert.equal(envelopeFilter({ visibility: v })(active), true);
    assert.equal(envelopeFilter({ visibility: v })(archived), false);
    assert.equal(envelopeFilter({ visibility: v })(deleted), false);
  }
  assert.deepEqual([active, archived, deleted].map(e => envelopeFilter({ visibility: "archived" })(e)), [false, true, false]);
  assert.deepEqual([active, archived, deleted].map(e => envelopeFilter({ visibility: "deleted" })(e)), [false, false, true]);
});


const drawerEnvelope:EnvelopeView={id:"fixture-envelope",owner_id:"fixture-owner",title:"Fixture agreement",state:"draft",version:1,routing:"parallel",folder:"",tags:[],created_at:"2026-11-27T00:00:00Z",documents:[{id:"fixture-document",name:"Fixture.pdf",sha256:"fictional-digest",size:100,geometry:[{x:0,y:0,width:612,height:792,rotation:0}]}],recipients:[{id:"fixture-recipient",name:"Avery Morgan",email:"avery@client.test",routing_order:1,status:"pending"}],fields:[],events:[],outputs:[],deliveries:[]};
const drawerWorkspace:WorkspaceView={company:{id:"fixture-company",name:"Northstar Studio"},role:"sender",userId:"fixture-owner",envelopes:[],verificationOnly:true,developmentLinks:false};

test("collapse retains controls and values but hides closed content from keyboard and accessibility",()=>{
 for(const open of [false,true]){
  const markup=renderToStaticMarkup(createElement(Collapse,{open,id:"fixture-filters"},createElement("input",{defaultValue:"Avery",name:"recipient"})));
  assert.match(markup,/value="Avery"/);assert.match(markup,/id="fixture-filters"/);
  assert.equal(markup.includes('inert=""'),!open);
  assert.equal(markup.includes('aria-hidden="true"'),!open);
  assert.equal(markup.includes('data-state="open"'),open);
 }
});

test("motion uses shared eased durations and reduced motion removes animations and delays entirely",()=>{
 const globals=postcss.parse(readFileSync(new URL("../app/globals.css",import.meta.url),"utf8"));
 const motion=postcss.parse(readFileSync(new URL("../app/style.css",import.meta.url),"utf8"));
 const values=new Map<string,string>();motion.walkRules(":root",rule=>rule.walkDecls(decl=>{values.set(decl.prop,decl.value);}));
 assert.ok(parseInt(values.get("--motion-popup")!)>=180&&parseInt(values.get("--motion-popup")!)<=220);
 assert.ok(parseInt(values.get("--motion-panel")!)>=260&&parseInt(values.get("--motion-panel")!)<=320);
 assert.match(values.get("--motion-ease")!,/^cubic-bezier\(/);
 const reduced=new Map<string,string>();globals.walkAtRules("media",media=>{if(media.params.includes("prefers-reduced-motion: reduce"))media.walkDecls(decl=>{reduced.set(decl.prop,decl.value);assert.equal(decl.important,true);});});
 assert.equal(reduced.get("animation"),"none");assert.equal(reduced.get("transition"),"none");assert.equal(reduced.get("scroll-behavior"),"auto");
});

test("the steps of a draft ask for files, reachable people, a name, and a signature field for everyone",()=>{
 const messages=(envelope:EnvelopeView,test=false)=>detailsProblems(envelope,test).map(([,message])=>message);
 assert.deepEqual(messages(drawerEnvelope),[]);
 assert.deepEqual(detailsProblems(emptyDraft()),[["choose-files","Add at least one file."],["add-person","Add at least one person who signs."],["envelope-title","Enter a name for the envelope."]]);
 assert.deepEqual(detailsProblems({...emptyDraft(),recipients:[{...drawerEnvelope.recipients[0],id:"one",name:" ",email:"avery@"}]}),[["choose-files","Add at least one file."],["name-one","Enter a name."],["email-one","Enter a full email address."],["envelope-title","Enter a name for the envelope."]]);
 const person=drawerEnvelope.recipients[0],withPerson=(change:Partial<typeof person>)=>({...drawerEnvelope,recipients:[{...person,...change}]});
 assert.deepEqual(messages(withPerson({email:"avery@example.com"})),[]);assert.equal(messages(withPerson({email:"avery@example.com"}),true).length,1);
 assert.deepEqual(messages(withPerson({accessCode:"12345"})),["Use 6 characters or more."]);assert.deepEqual(messages(withPerson({accessCode:""})),["Use 6 characters or more."]);
 assert.deepEqual(messages(withPerson({accessCode:"",has_access_code:true})),[],"the code that is already set stays");assert.deepEqual(messages(withPerson({accessCode:null,has_access_code:true})),[]);
 const copy=(email:string,name="",id=email)=>({id,name,email,gets:"signed" as const}),copied=(...copies:ReturnType<typeof copy>[])=>detailsProblems({...drawerEnvelope,copies});
 assert.deepEqual(copied(copy("records@"),copy("","Rui"),copy("","","empty")),[["copy-email-records@","Enter a full email address."],["copy-email-","Enter a full email address."]],"an empty row does not count");
 assert.deepEqual(copied(copy("a@client.test"),copy("A@client.test ")),[["copy-email-A@client.test ","This address is listed twice."]]);assert.equal(messages({...drawerEnvelope,copies:[copy("a@example.com")]},true).length,1);
 assert.equal(messages({...drawerEnvelope,tags:["x".repeat(31)]}).length,1);
 const signature:Field={id:"fixture-field",documentId:"fixture-document",recipientId:"fixture-recipient",type:"signature",page:0,x:20,y:20,width:180,height:40,required:true};
 const names=(fields:Field[],documents=drawerEnvelope.documents)=>{const missing=missingFields({...drawerEnvelope,documents,fields});return [missing.people.map(other=>other.name),missing.documents.map(file=>file.name)];};
 assert.deepEqual(names([]),[["Avery Morgan"],["Fixture.pdf"]]);assert.deepEqual(names([signature]),[[],[]]);
 assert.deepEqual(names([{...signature,required:false}]),[["Avery Morgan"],[]]);assert.deepEqual(names([{...signature,type:"date"}]),[["Avery Morgan"],[]]);
 assert.deepEqual(names([signature],[...drawerEnvelope.documents,{...drawerEnvelope.documents[0],id:"second",name:"Second.pdf"}]),[[],["Second.pdf"]]);
 // Addresses from before keep working.
 assert.deepEqual((["details","recipients","fields","sharing","review"] as const).map(draftStepOf),["details","details","fields","details","review"]);
});

test("a field dropped on any page, turned or not, is stored where it was dropped and stays on the paper",()=>{
 for(const rotation of [0,90,180,270])for(const page of [{x:0,y:0,width:612,height:792,rotation},{x:-20,y:35,width:400,height:900,rotation}]){
  for(const place of [{left:.1,top:.2,width:.3,height:.05},{left:.62,top:.9,width:.25,height:.06}]){
   const area=areaOnPage(place,page),shown=placeOnPage(area,page);
   for(const key of ["left","top","width","height"] as const)assert.ok(Math.abs(shown[key]-place[key])<.0005,`${rotation} ${key}`);
  }
  for(const place of [{left:-3,top:-3,width:.3,height:.05},{left:5,top:5,width:.3,height:.05},{left:.5,top:.5,width:4,height:4}]){
   const area=areaOnPage(place,page);assert.ok(area.x>=page.x&&area.y>=page.y&&area.x+area.width<=page.x+page.width+.01&&area.y+area.height<=page.y+page.height+.01,`${rotation} stays inside`);
  }
  for(const type of ["signature","initials","name","date","text","checkbox"] as const){const size=newFieldSize(type,page),paper=pageSize(page),area=areaOnPage({left:.2,top:.2,...size},page);assert.ok(area.width>=11.99&&area.height>=11.99);if(type==="signature")assert.ok(size.width*paper.width>size.height*paper.height,"a signature lies along the lines of the page as it is read");}
 }
});

test("embedded editor retains owner and role gates and provides inline loading without a workspace shell",()=>{
 const show=(envelope:EnvelopeView,workspace:WorkspaceView=drawerWorkspace)=>renderToStaticMarkup(createElement(EnvelopeEditor,{id:envelope.id,workspace,initialEnvelope:envelope,embedded:true}));
 for(const [role,owner,editable] of [["admin","another-owner",true],["sender","fixture-owner",true],["sender","another-owner",false],["read-only","fixture-owner",false]] as const){
  const workspace={...drawerWorkspace,role},envelope={...drawerEnvelope,owner_id:owner};
  assert.deepEqual(envelopePermissions(workspace,envelope),{canManage:editable,editable});
  assert.deepEqual(envelopePermissions(workspace,{...envelope,state:"sent"}),{canManage:editable,editable:false});
  const markup=show(envelope,workspace);
  for(const own of ["Who needs to sign?","More for this draft","Add file"])assert.equal(markup.includes(own),editable,own);
  assert.equal(/<input(?![^>]*disabled="")[^>]*id="envelope-title"/.test(markup),editable);
  assert.equal(markup.includes('id="envelope-activity"'),!editable);assert.doesNotMatch(markup,/app-sidebar|data-app-loader|All envelopes|app-layout/);
 }
 const loading=renderToStaticMarkup(createElement(EnvelopeEditor,{id:"fixture-envelope",workspace:drawerWorkspace,embedded:true}));
 assert.match(loading,/data-page-loader/);assert.match(loading,/sr-only">Loading envelope/);assert.doesNotMatch(loading,/data-app-loader|app-layout|app-sidebar/);
 const sent=show({...drawerEnvelope,state:"sent"});
 assert.doesNotMatch(sent,/Who needs to sign|Add file|More for this draft/);assert.match(sent,/Waiting for Avery Morgan\./);assert.match(sent,/More for this envelope/);
 // A deleted draft is not something to go on with. Only an administrator can bring it back.
 const deleted={...drawerEnvelope,lifecycle:{deleted_at:"2026-11-28T00:00:00Z"}};
 assert.match(show(deleted,{...drawerWorkspace,role:"admin"}),/This draft was deleted\..*Restore/);assert.doesNotMatch(show(deleted),/Restore|Who needs to sign/);
 // Without the right to send there is no form to fill in for nothing.
 const viewer=renderToStaticMarkup(createElement(EnvelopeEditor,{workspace:{...drawerWorkspace,role:"read-only"},embedded:true}));
 assert.match(viewer,/Ask an administrator/);assert.doesNotMatch(viewer,/Choose files/);
});

const inState=(state:string,change:Partial<EnvelopeView>={}):EnvelopeView=>({...drawerEnvelope,state,...change});
const signedBy=(name:string,day:string)=>({...drawerEnvelope.recipients[0],id:name,name,status:"signed",signed_at:`2026-12-${day}T12:00:00Z`});
const asked=(name:string,order=2)=>({...drawerEnvelope.recipients[0],id:name,name,routing_order:order});

test("one sentence says what is happening with an envelope in every state",()=>{
 const says=(state:string,change:Partial<EnvelopeView>={})=>envelopeStory(inState(state,change)).replaceAll("\u00a0"," "),pair=[signedBy("Avery Morgan","22"),asked("Jordan Lee")];
 assert.equal(says("sent"),"Waiting for Avery Morgan.");
 assert.equal(says("part-signed",{recipients:pair,routing:"sequential"}),"Waiting for Jordan Lee. Avery Morgan signed on Dec 22, 2026.");
 assert.equal(says("sent",{recipients:[asked("Avery Morgan",1),asked("Jordan Lee")],routing:"sequential"}),"Waiting for Avery Morgan. Jordan Lee signs next.");
 assert.equal(says("sent",{recipients:["Avery","Jordan","Robin","Sam","Kim"].map(name=>asked(name,1))}),"Waiting for Avery, Jordan and 3 others.");
 assert.equal(says("part-signed",{recipients:[signedBy("Avery","22"),signedBy("Robin","22"),asked("Jordan")]}),"Waiting for Jordan. 2 of 3 people have signed.");
 assert.equal(says("completed",{recipients:[signedBy("Avery Morgan","22")]}),"Avery Morgan signed on Dec 22, 2026.");
 assert.equal(says("completed",{recipients:[signedBy("Avery","22"),signedBy("Jordan","23")]}),"Everyone has signed. It was completed on Dec 23, 2026.");
 const event=(name:string)=>[{id:name,event:name,actor:"Fixture",created_at:"2026-12-23T12:00:00Z",data:{}}];
 assert.equal(says("declined",{recipients:[pair[0],{...pair[1],status:"declined"}],events:event("declined")}),"Jordan Lee declined to sign on Dec 23, 2026. 1 of 2 people had signed.");
 assert.match(says("expired",{recipients:pair,expires_at:"2026-12-27T12:00:00Z"}),/^The time to sign ended on Dec 27, 2026 at .*1 of 2 people had signed\.$/);
 assert.equal(says("voided",{events:event("voided")}),"This envelope was voided on Dec 23, 2026. Nobody can sign it any more.");
 assert.equal(says("draft"),"This draft hasn’t been sent yet.");
 assert.equal(says("completed",{lifecycle:{deleted_at:"2026-12-23T12:00:00Z"}}),"This envelope was deleted. The signed originals are kept.");
});

test("the menu of a sent envelope offers what each person may do in each state, and older addresses still lead there",()=>{
 const parts=(state:string,role:WorkspaceView["role"]="admin",change:Partial<EnvelopeView>={},workspace:Partial<WorkspaceView>={})=>envelopeParts({...drawerWorkspace,role,...workspace},inState(state,change)).flat();
 for(const state of ["sent","viewed","part-signed"])assert.deepEqual(parts(state),["share","template","schedule","evidence","void"]);
 for(const state of ["completed","declined","expired","voided"]){assert.deepEqual(parts(state),["share","template","schedule","evidence","archive","delete"]);assert.deepEqual(parts(state,"sender"),["share","template","schedule","evidence","archive"]);}
 assert.ok(parts("completed","admin",{lifecycle:{archived_at:"2026-12-23T12:00:00Z"}}).includes("restore"));assert.ok(!parts("completed","admin",{lifecycle:{deleted_at:"2026-12-23T12:00:00Z"}}).includes("delete"));
 assert.ok(parts("sent","admin",{copies:[{id:"c",name:"",email:"files@client.test",gets:"signed"}]}).includes("copy"));assert.ok(parts("sent","admin",{},{developmentLinks:true}).includes("links"));
 assert.deepEqual(parts("sent","read-only",{copies:[{id:"c",name:"",email:"files@client.test",gets:"signed"}]},{developmentLinks:true}),["evidence"]);assert.deepEqual(parts("draft"),[]);
 const arrives=(query:string,state="completed",role:WorkspaceView["role"]="admin")=>envelopeArrival(new URLSearchParams(query),{...drawerWorkspace,role},inState(state));
 assert.deepEqual(arrives("tab=activity"),{area:"activity"});assert.deepEqual(arrives("step=recipients"),{area:"people"});assert.deepEqual(arrives("step=signing"),{area:"people"});assert.deepEqual(arrives("step=fields"),{area:"documents"});
 assert.deepEqual(arrives("step=sharing"),{part:"share"});assert.deepEqual(arrives("step=lifecycle"),{part:"schedule"});assert.deepEqual(arrives("step=lifecycle","completed","read-only"),{});assert.deepEqual(arrives("step=other"),{});
});

test("a sent envelope is an overview with people, files and details, and an activity tab, without steps or fields to fill in",()=>{
 const render=(state:string,role:WorkspaceView["role"]="admin",change:Partial<EnvelopeView>={})=>renderToStaticMarkup(createElement(EnvelopeEditor,{id:drawerEnvelope.id,workspace:{...drawerWorkspace,role},initialEnvelope:inState(state,change),embedded:true}));
 for(const [state,role] of [["completed","admin"],["sent","admin"],["voided","sender"],["sent","read-only"],["draft","read-only"]] as const){
  const markup=render(state,role);
  assert.deepEqual([...markup.matchAll(/<h2[^>]*id="(\w+)-title"[^>]*>/g)].map(match=>match[1]),["people","documents","details"]);
  assert.deepEqual([...markup.matchAll(/role="tab"[^>]*data-state="(\w+)"[^>]*>(\w+)</g)].map(match=>match.slice(1)),[["active","Overview"],["inactive","Activity"]]);
  assert.doesNotMatch(markup,/<ol|<input|<textarea|role="combobox"|>Back<|>Next<|routing|freeze|frozen|crop box/i);
 }
 for(const role of ["admin","read-only"] as const){
  const waiting=render("sent",role,{note:"Fixture note",folder:"Fixture folder",tags:["one","two"]});for(const text of ["Fixture note","Fixture folder","one, two","avery@client.test","Fixture.pdf","1 page"])assert.ok(waiting.includes(text),text);
  assert.equal(waiting.includes("Copy the link"),role==="admin");
 }
 const signed={outputs:[{id:"o1",document_id:"fixture-document",name:"Fixture-signed.pdf",kind:"signed_pdf",sha256:"0".repeat(64),size:10}]};
 for(const role of ["admin","read-only"] as const)assert.match(render("completed",role,signed),/Download signed file</);
 for(const state of ["declined","expired","voided"]){assert.match(render(state),/Make a corrected copy/);assert.doesNotMatch(render(state,"read-only"),/Make a corrected copy/);}
 assert.match(render("voided","read-only",{reason:"Fictional reason"}),/Reason: (?:<!-- -->)?Fictional reason/);
});

test("drawer uses one real dialog title; a sent envelope has its status and menu, a draft its three steps",()=>{
 const render=(envelope?:EnvelopeView)=>renderToStaticMarkup(createElement(Dialog,{open:true},createElement(EnvelopeEditor,{id:envelope?.id,workspace:drawerWorkspace,initialEnvelope:envelope,embedded:true,onDismiss:()=>{}})));
 const markup=render({...drawerEnvelope,state:"sent"});
 assert.equal((markup.match(/data-slot="dialog-title"/g)??[]).length,1);
 assert.match(markup,/<h2[^>]*data-slot="dialog-title"[^>]*>Fixture agreement<\/h2>/);
 assert.match(markup,/data-slot="dialog-title"[^>]*>Fixture agreement<.*?status-sent.*?More for this envelope.*?aria-label="Close"/);
 for(const draft of [render(),render(drawerEnvelope)]){
  assert.equal((draft.match(/data-slot="dialog-title"/g)??[]).length,1);assert.match(draft,/data-slot="dialog-title"[^>]*>Send for signature</);
  assert.doesNotMatch(draft,/role="tablist"|id="envelope-activity"/);
  assert.deepEqual([...draft.match(/aria-label="Steps">(.*?)<\/ol>/)![1].matchAll(/<b>(.*?)<\/b>/g)].map(match=>match[1]),["Documents and people","Place fields","Review and send"]);
  assert.doesNotMatch(draft,/routing|freeze|crop box|\(pt\)/i);
 }
 // One place to add files: a drop area without any, a small tile beside them after that.
 assert.match(render(),/Drop your files here/);assert.doesNotMatch(render(drawerEnvelope),/Drop your files here/);
});

test("notices announce their message in the shared muted style",()=>{
 const answer=(done:string|null)=>renderToStaticMarkup(createElement(TaskAnswer,{task:{busy:false,at:"",error:null,done,run:()=>{},fail:()=>{},say:()=>{},clear:()=>{}}}));
 assert.doesNotMatch(answer(null),/notice/);
 for(const notice of ["Envelope shared.","Envelope voided."])assert.match(answer(notice),new RegExp(`class="notice"[^>]*>${notice}<`));
 const rules=new Map<string,Map<string,string>>();
 postcss.parse(readFileSync(new URL("../app/style.css",import.meta.url),"utf8")).walkRules(rule=>{const declarations=new Map<string,string>();rule.walkDecls(decl=>{declarations.set(decl.prop,decl.value);});rules.set(rule.selector,declarations);});
 assert.equal(rules.get(".notice")?.get("background"),"var(--muted)");
});

test("drawer links keep modified clicks and new-tab behavior while ordinary clicks embed the editor",()=>{
 const click={button:0,metaKey:false,ctrlKey:false,shiftKey:false,altKey:false,defaultPrevented:false};
 assert.equal(opensEnvelopeDrawer(click),true);
 for(const changed of [{button:1},{button:2},{metaKey:true},{ctrlKey:true},{shiftKey:true},{altKey:true},{defaultPrevented:true}])assert.equal(opensEnvelopeDrawer({...click,...changed}),false);
});


test("a draft saves what can be kept, leaves the rest on the screen and sends an access code only once",()=>{
 const person=drawerEnvelope.recipients[0],saved:EnvelopeView={...drawerEnvelope,note:"",copies:[{id:"c",name:"",email:"records@client.test",gets:"signed"}],folder:"Old",lifecycle:{reminder_days:3}};
 assert.equal(unsaved(saved,saved),false);assert.deepEqual(emptyDraft().recipients,[]);assert.equal(unsaved({...saved,recipients:addPerson({...saved,recipients:[]})},{...saved,recipients:[]}),false,"an empty row is not a change");
 // Unfinished names and addresses are kept. A name or tag that can't be saved yet keeps its saved value.
 const typing:EnvelopeView={...saved,title:" ",tags:["x".repeat(31)],copies:[{id:"c",name:" Rui ",email:"Records@",gets:"both"},{id:"d",name:" ",email:"",gets:"signed"}],note:" Hello ",recipients:[{...person,name:"",email:"Avery@"}]},payload=envelopeDraftPayload(typing,saved);
 assert.deepEqual([payload.title,payload.tags,payload.copies,payload.note],[saved.title,[],[{id:"c",name:"Rui",email:"records@",gets:"both"}],"Hello"]);
 assert.deepEqual(payload.recipients,[{id:person.id,name:"",email:"avery@",order:1}]);assert.equal(unsaved(typing,saved),true);
 assert.deepEqual(envelopeDraftPayload({...saved,copies:[]},saved).copies,[]);
 const code=(accessCode:string|null|undefined,before:Partial<typeof person>={})=>envelopeDraftPayload({...saved,recipients:[{...person,accessCode}]},{...saved,recipients:[{...person,...before}]}).recipients[0];
 assert.equal(code("12345").accessCode,undefined,"too short to keep");assert.equal(code("Avery-1").accessCode,"Avery-1");
 assert.equal("accessCode" in code("Avery-1",{accessCode:"Avery-1",has_access_code:true}),false,"already saved");
 assert.equal(code(null,{has_access_code:true}).accessCode,null);assert.equal("accessCode" in code(null),false);assert.equal("accessCode" in code(undefined,{has_access_code:true}),false);
 // The order of people is the order on the screen. The order of files is sent only when it changed.
 const second={...person,id:"second",name:"Jordan Lee",email:"jordan@client.test"},files=[saved.documents[0],{...saved.documents[0],id:"other",name:"Other.pdf"}],two={...saved,documents:files,recipients:[second,person]};
 assert.deepEqual(envelopeDraftPayload(two).recipients.map(other=>[other.id,other.order]),[["second",1],[person.id,2]]);
 assert.equal("documentOrder" in envelopeDraftPayload(two),false);assert.deepEqual(envelopeDraftPayload({...two,documents:[...files].reverse()},two).documentOrder,["other","fixture-document"]);
 // After a lost answer the server's version shows whether the save arrived.
 assert.equal(sameSaved(payload,{...saved,note:"Hello",copies:payload.copies,recipients:[{...person,name:"",email:"avery@"}]}),true);assert.equal(sameSaved(payload,saved),false);
 assert.equal(namedByFile({...saved,title:"Fixture"}),true);assert.equal(namedByFile(saved),false);assert.equal(namedByFile(emptyDraft()),true);
 const signing:EnvelopeView={...two,routing:"sequential",state:"sent",recipients:[{...person,routing_order:1},{...second,routing_order:2}]};
 assert.equal(signingTurn(signing,signing.recipients[0]),null);assert.equal(signingTurn(signing,signing.recipients[1])?.name,"Avery Morgan");assert.equal(signingTurn({...signing,routing:"parallel"},signing.recipients[1]),null);
 assert.equal(signingTurn({...signing,recipients:[{...signing.recipients[0],status:"signed"},signing.recipients[1]]},signing.recipients[1]),null);
});

test("native scheduling creates, keeps and retargets the one project job",async()=>{
 const {reconcileManagedSchedule}=await import("../server/managed-scheduler");
 const old={...process.env};
 const commands: {name:string;input:any}[]=[];
 let existing:any;
 const send=async(command:{constructor:{name:string};input:unknown})=>{
  const name=command.constructor.name;
  commands.push({name,input:command.input});
  if(name==="GetScheduleCommand"){
   if(!existing)throw Object.assign(new Error("Missing schedule"),{name:"ResourceNotFoundException"});
   return existing;
  }
  existing=command.input;
  return {};
 };
 try{
  Object.assign(process.env,{
   AWS_REGION:"ap-south-1",AWS_SCHEDULER_GROUP:"neander-accord-fixture",
   AWS_SCHEDULER_EXECUTION_ROLE_ARN:"arn:aws:iam::000000000000:role/fixture",
   ACCORD_JOB_FUNCTION_ARN:"arn:aws:lambda:ap-south-1:000000000000:function:accord-fixture",
   ACCORD_JOB_SECRET:"isolated-scheduler-fixture-secret",
  });
  const client={send} as unknown as Parameters<typeof reconcileManagedSchedule>[0];
  await reconcileManagedSchedule(client);
  await reconcileManagedSchedule(client);
  process.env.ACCORD_JOB_FUNCTION_ARN+=":updated";
  await reconcileManagedSchedule(client);
  assert.deepEqual(commands.map(step=>step.name),["GetScheduleCommand","CreateScheduleCommand","GetScheduleCommand","GetScheduleCommand","UpdateScheduleCommand"]);
  assert.equal(commands[1].input.GroupName,process.env.AWS_SCHEDULER_GROUP);
  assert.equal(commands[1].input.ScheduleExpression,"rate(1 minute)");
  assert.deepEqual(JSON.parse(commands[1].input.Target.Input),{authorization:process.env.ACCORD_JOB_SECRET});
  assert.equal(commands[4].input.Target.Arn,process.env.ACCORD_JOB_FUNCTION_ARN);
 }finally{for(const name of Object.keys(process.env))if(!(name in old))delete process.env[name];Object.assign(process.env,old);}
});
test("a field sits on the shown page where the PDF reader puts it, for every rotation",async()=>{
 const { getDocument }=await import("pdfjs-dist/legacy/build/pdf.mjs"),field={x:70,y:120,width:150,height:36};
 for(const rotation of [0,90,180,270]){
  const file=await PDFDocument.create(),page=file.addPage([600,800]);page.setCropBox(20,30,560,700);page.setRotation(degrees(rotation));
  const opened=await getDocument({data:await file.save()}).promise,viewport=(await opened.getPage(1)).getViewport({scale:1}),size=pageSize({x:20,y:30,width:560,height:700,rotation});
  assert.deepEqual([size.width,size.height],[viewport.width,viewport.height]);
  const [a,b]=viewport.convertToViewportPoint(field.x,field.y),[c,d]=viewport.convertToViewportPoint(field.x+field.width,field.y+field.height),place=placeOnPage(field,{x:20,y:30,width:560,height:700,rotation});
  for(const [seen,wanted] of [[place.left*size.width,Math.min(a,c)],[place.top*size.height,Math.min(b,d)],[place.width*size.width,Math.abs(a-c)],[place.height*size.height,Math.abs(b-d)]])assert.ok(Math.abs(seen-wanted)<.01,`${rotation}: ${seen} instead of ${wanted}`);
  await opened.loadingTask.destroy();
 }
});
test("fields are filled in from top to bottom, and only what blocks the signature is open",()=>{
 const page={x:0,y:0,width:600,height:800,rotation:0},field=(id:string,type:Field["type"],documentId:string,at:number,x:number,y:number,required=true):Field=>({id,type,documentId,recipientId:"r",page:at,x,y,width:100,height:20,required});
 const fields=[field("d","text","two",0,10,700),field("c","text","one",1,10,700,false),field("b","text","one",0,300,500),field("a","checkbox","one",0,10,500)],order=inReadingOrder(fields,[{id:"one",name:"1",geometry:[page,page]},{id:"two",name:"2",geometry:[page]}]);
 assert.deepEqual(order.map(item=>item.id),["a","b","c","d"]);
 const open=(answers:Answers)=>openFields(order,answers,()=>0).map(item=>item.id);
 assert.deepEqual(open({}),["a","b","d"]);assert.deepEqual(open({a:true,b:"  ",d:"Words"}),["b"]);assert.deepEqual(open({a:true,b:"Words",c:"long ".repeat(90),d:"Łódź"}),["c","d"]);
});
test("initials come from the name and one drawing fits every field",()=>{
 assert.equal(initialsOf("  avery  jo morgan "),"AJM");assert.equal(initialsOf(""),"");
 const strokes=[Array.from({length:900},(_,index)=>[100+index/9,60+(index%50)] as [number,number])],field=(width:number,height:number):Field=>({id:"f",documentId:"d",recipientId:"r",type:"signature",page:0,x:0,y:0,width,height,required:true});
 for(const [width,height] of [[180,40],[40,90],[20,12]]){
  const points=parseDrawing(answerFrom({strokes},field(width,height))).flat(),xs=points.map(([x])=>x*width),ys=points.map(([,y])=>y*height),wide=Math.max(...xs)-Math.min(...xs),high=Math.max(...ys)-Math.min(...ys);
  assert.ok(points.length<=300);assert.ok(Math.abs(wide/high-100/49)<.15,`${width}x${height}: ${wide/high}`);
 }
 const turned=parseDrawing(answerFrom({strokes},field(40,180),90)).flat(),xs=turned.map(([x])=>x);assert.ok(Math.max(...xs)-Math.min(...xs)>.3,"a turned page uses the box as it is read");
});
test("the signing day follows the server's clock in the signer's time zone",()=>{
 const device=Date.parse("2026-01-01T10:00:00Z"),server=Date.parse("2026-12-28T22:30:00Z"),ahead=server-device;
 assert.equal(dayNow(ahead,"UTC",device),"2026-12-28");assert.equal(dayNow(ahead,"Asia/Tokyo",device),"2026-12-29");assert.equal(dayNow(ahead,"Pacific/Honolulu",device),"2026-12-28");
 const now=new Date(server);for(const [day,fine] of [["2026-12-27",false],["2026-12-28",true],["2026-12-29",true],["2026-12-30",false]] as const)assert.equal(isTodaySomewhere(day,now),fine,day);
 assert.equal(isTodaySomewhere("2026-12-27",new Date("2026-12-28T11:00:00Z")),true);
});
test("a date filter means a day where the person is, across midnight and a clock change",()=>{
 const row=(created_at:string)=>({created_at,title:"Fictional",state:"sent",folder:"",tags:[]}),fits=(at:string,day:string,zone:string)=>envelopeFilter({from:day,to:day},zone)(row(at));
 assert.equal(fits("2026-12-27T20:00:00Z","2026-12-28","Asia/Kolkata"),true);assert.equal(fits("2026-12-27T20:00:00Z","2026-12-27","Asia/Kolkata"),false);assert.equal(fits("2026-12-28T03:00:00Z","2026-12-27","America/New_York"),true);
 assert.equal(fits("2026-03-08T06:30:00Z","2026-03-08","America/New_York"),true);assert.equal(fits("2026-03-09T03:30:00Z","2026-03-08","America/New_York"),true);assert.equal(knownTimeZone("Not/AZone"),false);assert.equal(knownTimeZone("Asia/Kolkata"),true);
});
test("activity is told as rows: what happened, who did it, and what is known about it",()=>{
 const row=(event:string,values={})=>activityRow({id:event,event,actor:"recipient:Avery Morgan",created_at:"2026-12-22T10:00:00Z",data:{},...values} as EnvelopeView["events"][number]),by={actor:"u1",actor_name:"Alex Rivera"};
 assert.deepEqual(row("signed",{actor_email:"avery@client.test"}),{what:"Signed",who:"Avery Morgan",details:["avery@client.test"]});
 assert.deepEqual(row("reminder_queued",{...by,about:"Jordan Lee",about_email:"jordan@client.test"}),{what:"Sent a reminder",who:"Alex Rivera",details:["Jordan Lee","jordan@client.test"]});
 // The app does this by itself, whoever happened to open the page at that moment.
 for(const event of ["expired","completed","retention_archived"])assert.equal(row(event,by).who,"The app",event);
 const from={name:"Avery Morgan",email:"a@client.test"},to={name:"Casey Stone",email:"c@client.test"};
 assert.deepEqual(row("recipient_corrected",{...by,about:"Casey Stone",about_email:"c@client.test",data:{from,to}}),{what:"Changed who signs",who:"Alex Rivera",details:["Avery Morgan → Casey Stone","a@client.test → c@client.test"]});
 assert.deepEqual(row("recipient_corrected",{...by,about:"Avery Morgan",about_email:"a@client.test",data:{from,to:from}}),{what:"Set a new access code",who:"Alex Rivera",details:["Avery Morgan","a@client.test"]});
 assert.deepEqual(row("voided",{...by,data:{reason:"Wrong price list"}}).details,["Reason: Wrong price list"]);assert.deepEqual(row("recipient_link_reissued",{...by,data:{reason:"Sender reissued the signing link"}}).details,[]);
 assert.deepEqual(row("envelope_schedule",{...by,data:{reason:"",reminderDays:7,retentionDays:1}}).details,["Reminders: every week","Kept for 1 day"]);
 for(const event of ["signed","code_failed","viewed","voided","shared","something_new"])assert.doesNotMatch(JSON.stringify(row(event)),/_|recipient:/,event);
});
test("opening and downloading a file read differently, and an older entry doesn’t claim to know which it was",()=>{
 const what=(event:string,data={})=>activityRow({id:event,event,actor:"u1",actor_name:"Alex Rivera",file:"Price list.pdf",created_at:"2026-12-22T10:00:00Z",data});
 assert.deepEqual(what("sender_opened"),{what:"Opened a file",who:"Alex Rivera",details:["Price list.pdf"]});assert.equal(what("sender_downloaded",{purpose:"download"}).what,"Downloaded a file");
 assert.equal(what("sender_downloaded").what,"Opened or downloaded a file");
 assert.equal(what("completion_opened").what,"Opened a signed file");assert.equal(what("completion_downloaded").what,"Downloaded a signed file");assert.equal(what("copy_opened").what,"Opened their copy");
});
test("a file is only taken for looked at when the request says so, and a download is saved by the browser",()=>{
 const use=(query:string)=>fileUse(new URL(`https://app.test/api/envelopes/one/documents?file=two${query}`));assert.equal(use("&for=view"),"view");for(const query of ["","&for=","&for=VIEW","&for=download","&for=print"])assert.equal(use(query),"download",query);
 const kept=(use?:"view"|"download")=>file({bytes:Buffer.from("abc"),sha256:hash("abc"),name:"a.pdf"},use).headers.get("content-disposition");assert.match(kept("view")!,/^inline; /);assert.match(kept("download")!,/^attachment; /);
});
test("a refused value is named with its person and in plain words",()=>{
 const check=(input:unknown)=>{const result=draftInput.safeParse(input);assert.equal(result.success,false);return plainProblems(result.error!);},person=(values={})=>({id:randomUUID(),name:"Avery Morgan",email:"avery@client.test",order:1,...values});
 const text=check({version:1,title:"",routing:"parallel",recipients:[person(),person({order:2,accessCode:"123"})],fields:[]});assert.match(text,/Enter a name of the envelope\./);assert.match(text,/Person 2: .*access code/);assert.doesNotMatch(text,/recipients|accessCode|Invalid|expected|string|_/);
});
test("saved contacts match by the start of a word or address, each person once",()=>{
 const people=["Avery Morgan","Dana Okafor","Mina Danvers"].map((name,index)=>({id:String(index),name,email:`${name.split(" ")[0].toLowerCase()}@client.test`})),found=(typed:string,taken:string[]=[])=>matchContacts(people,typed,taken).map(({name})=>name);
 assert.deepEqual(found("dan"),["Dana Okafor","Mina Danvers"]);assert.deepEqual(found("DAN",["Dana@client.test"]),["Mina Danvers"]);assert.deepEqual(found("ana"),[]);assert.equal(found("").length,3);
});
test("replies go to the sender when there is one, and a test address is never written to",async()=>{
 const settings={AWS_REGION:"ap-south-1",AWS_SES_CONFIGURATION_SET:"fixture",NEANDER_EMAIL_FROM:"signed@example.com"},before=Object.fromEntries(Object.keys(settings).map(key=>[key,process.env[key]])),asked:unknown[]=[],send=async(command:{input:{ReplyToAddresses?:string[]}})=>{asked.push(command.input.ReplyToAddresses);return {MessageId:"fictional"};};
 try{Object.assign(process.env,settings);const mail={email:"person@example.com",subject:"Fictional",text:"Fictional",html:"<p>Fictional</p>"};await providerSend({...mail,replyTo:"alex@example.com"},send);await providerSend(mail,send);assert.deepEqual(asked,[["alex@example.com"],undefined]);assert.equal((await providerSend({...mail,email:"person@client.test"},send)).status,"qa_blocked");assert.equal(asked.length,2);}
 finally{for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;}
});


test("uploaded signatures validate bytes, dimensions and field eligibility; 200 repeated images fit the submit cap",()=>{
 const image=signatureValue(),parsed=parseSignatureImage(image),field={id:"signature",type:"signature"} as Field;
 assert.equal(parsed.width,120);assert.equal(parsed.height,40);
 assert.equal(answerFrom({image},field),image);assert.equal(answerProblem(field,image),null);
 assert.deepEqual(valuesInput.parse({signature:image}),{signature:image});validateValues([field],{signature:image});
 assert.throws(()=>validateValues([{...field,type:"text",width:160,height:24}],{signature:image}),/too long/);
 const repeated=Object.fromEntries(Array.from({length:200},()=>[randomUUID(),IMAGE_PREFIX+"data:image/png;base64,"+"A".repeat(4096)]));
 assert.ok(Buffer.byteLength(JSON.stringify({idempotencyKey:randomUUID(),values:repeated}))<1024*1024);
 const source=signaturePng(),boundary=signaturePngAtSize(SIGNATURE_FILE_BYTES);
 assert.equal(signatureSource(boundary,"image/png").width,120);
 assert.throws(()=>signatureSource(Buffer.alloc(SIGNATURE_FILE_BYTES+1),"image/png"),/too large/);
 assert.throws(()=>signatureSource(source,"image/jpeg"),/couldn’t be read/);
 assert.throws(()=>signatureSource(signaturePng(2049,1),"image/png"),/2048/);
 for(const bad of [IMAGE_PREFIX+"https://example.test/sign.png",IMAGE_PREFIX+"data:image/svg+xml;base64,AAAA",image.slice(0,-4),image.replace("iVBOR","AAAAA"),signatureValue(513,1),IMAGE_PREFIX+"data:image/png;base64,"+Buffer.alloc(3073).toString("base64")])assert.throws(()=>validateValues([field],{signature:bad}));
 // Recompute the chunk CRC around invalid/truncated compressed data to exercise raster validation.
 const header=source.subarray(8,33),badRaster=Buffer.concat([source.subarray(0,8),header,pngChunk("IDAT",Buffer.from([120,156,0,0,0,0])),pngChunk("IEND",Buffer.alloc(0))]);
 assert.throws(()=>parseSignatureImage(IMAGE_PREFIX+"data:image/png;base64,"+badRaster.toString("base64")));
 for(const size of [0,513])assert.throws(()=>parseSignatureImage(signatureValue(size,1)));
 const wide=signaturePng(512,512);assert.ok(parseSignatureImage(IMAGE_PREFIX+"data:image/png;base64,"+wide.toString("base64")).width===512);
 const chunked=(type:string,contents:Buffer)=>IMAGE_PREFIX+"data:image/png;base64,"+Buffer.concat([source.subarray(0,-12),pngChunk(type,contents),source.subarray(-12)]).toString("base64");
 assert.throws(()=>parseSignatureImage(chunked("acTL",Buffer.alloc(8))));
 assert.throws(()=>parseSignatureImage(chunked("sRGB",Buffer.alloc(100))));
 const invalidScanline=Buffer.concat([source.subarray(0,8),header,pngChunk("IDAT",zlibSync(new Uint8Array(120*40*3+40).fill(255))),pngChunk("IEND",Buffer.alloc(0))]);
 assert.throws(()=>parseSignatureImage(IMAGE_PREFIX+"data:image/png;base64,"+invalidScanline.toString("base64")));
 const small=signaturePng(1,1),bomb=Buffer.concat([small.subarray(0,33),pngChunk("IDAT",zlibSync(new Uint8Array(1024*1024))),small.subarray(-12)]);
 assert.throws(()=>parseSignatureImage(IMAGE_PREFIX+"data:image/png;base64,"+bomb.toString("base64")));

 const markup=renderMarkup(createElement(AnswerInk,{type:"signature",value:image,box:{width:160,height:36}}));
 assert.match(markup,/<image/);assert.match(markup,/data:image\/png;base64/);assert.doesNotMatch(markup,/<text/);
 assert.equal(imageFit({width:120,height:40},{width:160,height:36}).width,90);
});

test("uploaded raster signatures preserve upright orientation, crop offsets and aspect at every PDF rotation",async()=>{
 for(const rotation of [0,90,180,270]){
  const fixture=await signingPdfFixture([rotation],"fictional-image",["avery"]),mark=fixture.marks[0],value=signatureValue();
  const [page]=await paintedPages(await flatten(fixture.bytes,[mark.field],{[mark.field.id]:value}));
  const fit=imageFit({width:120,height:40},mark.rect);
  let ink=0,misses=0;
  // Compare every pixel against the independent top-origin L raster, excluding one pixel of antialiasing.
  for(let y=0;y<page.height;y++)for(let x=0;x<page.width;x++){
   const u=(x-mark.rect.x-fit.x)/fit.width,v=(y-mark.rect.y-fit.y)/fit.height;
   const expected=u>0&&u<1&&v>0&&v<1&&((u<.15&&v<.85)||(v>.65&&u<.75));
   const near=[u,u-.15,u-.75,u-1].some(n=>Math.abs(n)<2/fit.width)||[v,v-.65,v-.85,v-1].some(n=>Math.abs(n)<2/fit.height);
   if(near)continue;
   const at=(y*page.width+x)*4,actual=page.data[at]<100&&page.data[at+1]<100&&page.data[at+2]<100;
   if(expected)ink++;if(expected!==actual)misses++;
  }
  assert.ok(ink>100);assert.ok(misses<5,`rotation ${rotation}: ${misses} mismatched pixels`);
 }
});


test("submission transport never decodes images; assigned repeats decode once per validation",()=>{
 const image=IMAGE_PREFIX+"data:image/png;base64,"+signaturePng(512,512,4).toString("base64");
 const fields=Array.from({length:200},(_,index)=>({id:randomUUID(),type:index%2?"signature":"initials"} as Field));
 const values=Object.fromEntries(fields.map(field=>[field.id,image]));
 const decode=globalThis.atob;let calls=0;
 globalThis.atob=value=>{calls++;return decode(value);};
 try{
  valuesInput.parse(values);assert.equal(calls,0,"transport parsing must not decompress images");
  assert.throws(()=>validateValues(fields,{...values,foreign:image}),/200/);assert.equal(calls,0);
  assert.throws(()=>validateValues(fields.slice(1),values),/not assigned/);assert.equal(calls,0);
  validateValues(fields,values);assert.equal(calls,1,"200 applications of one image decode only once");
  validateValues(fields,values);assert.equal(calls,2,"validation cache must not outlive a request");
  assert.throws(()=>validateValues(fields,{...values,[fields[1].id]:image.slice(0,-4)}),/couldn’t be read/);
  assert.throws(()=>validateValues(fields,{...values,[fields[0].id]:"drawn:v1:invalid"}));
  assert.throws(()=>validateValues(fields,{...values,[fields[0].id]:"A".repeat(20001)}));
 }finally{globalThis.atob=decode;}
});

test("image-prefixed signer and sender text stays literal in previews and PDFs",async()=>{
 const literal="image:v1: invoice reference",box={width:240,height:36};
 const field={id:randomUUID(),documentId:randomUUID(),recipientId:randomUUID(),type:"text",page:0,x:40,y:50,...box,required:true} as Field;
 const page={x:0,y:0,width:600,height:800,rotation:0};
 for(const type of ["text","name"] as const){
  const own={...field,type};validateValues([own],{[own.id]:literal});
  const markup=renderMarkup(createElement(AnswerInk,{type,value:literal,box}));
  assert.equal(markupText(markup),literal);assert.doesNotMatch(markup,/<image/);
  const pdf=await flatten(await syntheticPdf("Fictional prefix text"),[own],{[own.id]:literal});
  assert.ok((await pdfTextItems(pdf)).some(item=>item.text===literal));
 }
 const sender={...field,value:literal};
 assert.equal(markupText(renderMarkup(createElement(SenderText,{field:sender,page}))),literal);
 assert.equal(senderTextProblem(sender),null);assert.equal(answerProblem(field,literal),null);
 assert.ok(answerProblem({...field,width:12,height:12},literal));
 assert.ok(senderTextProblem({...sender,width:12,height:12}));
 assert.ok(answerProblem(field,"image:v1:😀"));
 assert.ok(senderTextProblem({...sender,value:"image:v1:😀"}));
 for(const type of ["signature","initials"] as const){
  assert.equal(renderMarkup(createElement(AnswerInk,{type,value:"image:v1:invalid",box})),"");
  assert.match(answerProblem({...field,type},"image:v1:invalid")!,/couldn’t be read/);
  assert.throws(()=>validateValues([{...field,type}],{[field.id]:"image:v1:invalid"}),/couldn’t be read/);
 }
});

test("SES PDF attachments preserve bytes, sanitize names and fail explicitly above the MIME budget",async()=>{
 const {providerSend,maxMailBytes,pdfAttachmentName}=await import('../server/managed-mail');
 const config={AWS_REGION:'ap-south-1',NEANDER_EMAIL_FROM:'fictional@example.com',AWS_SES_CONFIGURATION_SET:'isolated'};
 const saved=Object.fromEntries(Object.keys(config).map(key=>[key,process.env[key]]));Object.assign(process.env,config);
 const bytes=await syntheticPdf('Fictional attachment');
 const message={email:'fictional-recipient@example.com',subject:'Completed',text:'Signed',html:'<p>Signed</p>',attachments:[{name:'../../signed\r\nBcc:other@example.com.pdf',bytes}]};
 try{
  let calls=0;
  const transport:NonNullable<Parameters<typeof providerSend>[1]>=async command=>{
   calls++;const attachment=command.input.Content!.Simple!.Attachments![0];
   assert.deepEqual(attachment.RawContent,bytes);assert.equal(attachment.ContentType,'application/pdf');
   assert.equal(attachment.ContentDisposition,'ATTACHMENT');assert.equal(attachment.ContentTransferEncoding,'BASE64');
   assert.match(attachment.FileName!,/^[a-zA-Z0-9._ -]+\.pdf$/);assert.ok(!/[\r\n/\\]/.test(attachment.FileName!));
   return {MessageId:'synthetic-attachment'};
  };
  assert.equal((await providerSend(message,transport)).status,'provider_accepted');
  assert.notEqual(pdfAttachmentName('same.pdf',0),pdfAttachmentName('same.pdf',1));
  const oversized=await providerSend({...message,attachments:[{name:'large.pdf',bytes:Buffer.alloc(maxMailBytes)}]},transport);
  assert.equal(oversized.status,'failed');assert.match(oversized.detail,/size limit/);assert.equal(calls,1);
  assert.equal((await providerSend({...message,email:'fictional@qa.test'},transport)).status,'qa_blocked');assert.equal(calls,1);
 }finally{for(const [key,value] of Object.entries(saved))if(value===undefined)delete process.env[key];else process.env[key]=value;}
});

test("completion attachments require every saved PDF, verify hashes and bound reads to the company and envelope",async()=>{
 const {completionAttachments}=await import('../server/automation');
 const {maxMailBytes}=await import('../server/managed-mail');
 const {hash}=await import('../server/crypto');
 const bytes=await syntheticPdf('Fictional saved evidence');
 const job={company_id:'fictional-company',envelope_id:'fictional-envelope'};
 const file={name:'signed.pdf',bytes,sha256:hash(bytes)};
 const load=async(metadata:unknown[],files:unknown[])=>{
  let calls=0;
  const client={query:async(sql:string,params:unknown[])=>{
   calls++;
   if(calls===1){assert.match(sql,/e\.company_id=\$2/);assert.deepEqual(params,[job.envelope_id,job.company_id]);return {rows:metadata};}
   assert.match(sql,/envelope_id=\$1/);assert.deepEqual(params,[job.envelope_id,['fictional-output']]);return {rows:files};
  }} as unknown as Parameters<typeof completionAttachments>[0];
  return {result:await completionAttachments(client,job),calls};
 };
 const metadata=[{id:'fictional-output',size:bytes.length}];
 assert.deepEqual((await load(metadata,[file])).result,{attachments:[{name:file.name,bytes}]});
 for(const files of [[],[{...file,sha256:'bad-digest'}],[{...file,bytes:Buffer.from('damaged')}]]){
  const {result}=await load(metadata,files);assert.ok('error' in result);assert.match(result.error,/verification failed/);
 }
 for(const rows of [[],[{id:null,size:null}]]){
  const failed=await load(rows,[]);assert.ok('error' in failed.result);assert.match(failed.result.error,/unavailable/);assert.equal(failed.calls,1);
 }
 const large=await load([{id:'fictional-output',size:maxMailBytes}],[]);
 assert.ok('error' in large.result);assert.match(large.result.error,/size limit/);assert.equal(large.calls,1,"oversize PDFs are rejected before fetching bytes");
});
