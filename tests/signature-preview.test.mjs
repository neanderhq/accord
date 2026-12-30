import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import test from "node:test";
import { server } from "../scripts/signature-preview.mjs";

// Exercise the actual request handler without opening a listener or an app.
const request=(url,method="GET")=>new Promise(resolve=>{
 const response={writeHead(status,headers){this.status=status;this.headers=headers;},end(body){resolve({status:this.status,headers:this.headers,body});}};
 server.emit("request",{url,method,headers:{host:"attacker.example",authorization:"Bearer fictional",cookie:"session=fictional",accept:"text/html"}},response);
});

test("fictional preview rejects absolute, network-path and ambiguous targets before forwarding",async t=>{
 const forward=t.mock.method(http,"request",()=>assert.fail("unsafe target reached upstream"));
 for(const target of [
  "http://attacker.example/_next/static/app.js","https://user:password@attacker.example/pdfjs/worker.js",
  "//attacker.example/_next/static/app.js","///attacker.example/pdfjs/worker.js",
  "/\\attacker.example/_next/static/app.js","/_next/static/../../api/workspace",
  "/_next/static/%2e%2e/%2e%2e/api/workspace","/%2f%2fattacker.example/pdfjs/worker.js",
  "/pdfjs/./worker.js","/pdfjs/worker.js\n","/pdfjs/worker.js\r\nHost: attacker.example",
 ])assert.equal((await request(target)).status,400,target);
 assert.equal(forward.mock.callCount(),0);
});

test("fictional preview forwards normal resources only to its fixed loopback authority",async t=>{
 const forwarded=[];
 t.mock.method(http,"request",(options,respond)=>{
  forwarded.push(options);
  const outgoing=new EventEmitter();outgoing.end=()=>respond({statusCode:200,headers:{"Content-Type":"text/plain"},pipe:res=>res.end("fictional resource")});return outgoing;
 });
 for(const target of ["/sign/fictional-signature-upload","/_next/static/chunks/app-123.js?v=1&name=hello%20world","/pdfjs/pdf.worker.min.mjs","/favicon.ico"]){
  for(const method of ["GET","HEAD"]){
   const response=await request(target,method);assert.equal(response.status,200);assert.equal(response.body,"fictional resource");
   assert.deepEqual(forwarded.at(-1),{protocol:"http:",hostname:"127.0.0.1",port:56327,path:target,method,headers:{accept:"text/html"}});
  }
 }
});

test("fictional API responses stay local and all writes and other API calls remain blocked",async t=>{
 t.mock.method(http,"request",()=>assert.fail("fixture or write reached upstream"));
 const base="/api/sign/fictional-signature-upload";
 assert.equal(JSON.parse((await request(base)).body).recipient.email,"avery@client.test");
 const pdf=await request(base+"/document");assert.equal(pdf.status,200);assert.equal(pdf.headers["Content-Type"],"application/pdf");
 const png=await request("/fixture-signature.png");assert.equal(png.status,200);assert.equal(png.headers["Content-Type"],"image/png");
 for(const [target,method] of [[base+"/submit","POST"],[base+"/consent","POST"],["/_next/static/app.js","PUT"],["/api/workspace","GET"],["/api/workspace","HEAD"]]){
  const response=await request(target,method);assert.equal(response.status,400);assert.equal(JSON.parse(response.body).code,"FIXTURE_ONLY");
 }
 assert.equal((await request("/unrelated")).status,404);
 assert.equal((await request("/")).headers.Location,"/sign/fictional-signature-upload");
});
