// Run the existing fictional signer browser harness without starting an app server.
// Browser routes serve bundled real components/styles; every API stays intercepted.
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runSigningTests } from "./signing.browser.mjs";
const result=await build({stdin:{contents:'import React from "react";import {createRoot} from "react-dom/client";import {Signing} from "./components/signing";createRoot(document.getElementById("root")).render(<Signing token="fictional-signing-token"/>);',resolveDir:process.cwd(),loader:"tsx"},bundle:true,write:false,platform:"browser",format:"esm",define:{"process.env.NODE_ENV":'"production"',"process.env":"{}"},logLevel:"silent"});
const globalCss=await postcss([tailwind()]).process(await readFile("app/globals.css","utf8"),{from:resolve("app/globals.css")});
const fontCss=await Promise.all([400,500,600,700].map(weight=>readFile(`node_modules/@fontsource/inter/${weight}.css`,"utf8")));
const css=[...fontCss,globalCss.css,...await Promise.all(["app/motion.css","app/style.css"].map(path=>readFile(path,"utf8")))].join("\n");
const files=new Map([
 ["/fixture.js",{contentType:"text/javascript",body:result.outputFiles[0].text}],
 ["/fixture.css",{contentType:"text/css",body:css}],
 ["/sign/fictional-signing-token",{contentType:"text/html",body:'<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>'}],
]);
process.env.ACCORD_SIGNING_ORIGIN="http://127.0.0.1:56327";
const pdfRoot=resolve("node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs");
await runSigningTests({only:process.argv[2]||"uploaded",async install(context){
 await context.route("**/*",async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!=="http://127.0.0.1:56327")return route.abort();
  if(url.pathname.startsWith("/api/"))return route.fallback();
  if(request.method()!=="GET")throw new Error("Non-fixture write blocked");
  const file=files.get(url.pathname);if(file)return route.fulfill(file);
  if(url.pathname==="/pdfjs/pdf.worker.min.mjs")return route.fulfill({contentType:"text/javascript",body:await readFile(pdfRoot)});
  if(/^\/files\/inter-[a-z0-9-]+\.woff2?$/.test(url.pathname))return route.fulfill({contentType:"font/woff2",body:await readFile(resolve("node_modules/@fontsource/inter",url.pathname.slice(1)))});
  if(url.pathname==="/product-mark.svg")return route.fulfill({contentType:"image/svg+xml",body:await readFile("public/product-mark.svg")});
  if(url.pathname.startsWith("/fonts/")&&!url.pathname.includes(".."))return route.fulfill({contentType:"font/ttf",body:await readFile(resolve("public",url.pathname.slice(1)))});
  return route.abort();
 });
}});
