import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { certificatePdf,wrap,type Certificate } from "../server/certificate";
import { pdfTextItems } from "./helpers/signing-pdf";

const at=(minute:number)=>new Date(Date.UTC(2026,11,28,9,minute,5)),sha=(digit:string)=>digit.repeat(64);
const person=(name:string)=>({name,email:"somebody@client.test",code:false,opened:at(1),agreed:at(2),signed:at(3)});
const file={name:"Office lease.pdf",pages:1,sentSha256:sha("a"),signedSha256:sha("b")};
const sample:Certificate={id:"5d0a7c39-7f7e-4d7b-9f0a-2b7d1f0c9a11",title:"Office lease 2027",sender:"Sam Rivera",sentAt:at(0),completedAt:at(4),inOrder:false,documents:[file],people:[person("Avery Morgan")]};
async function read(certificate:Certificate) {
  const bytes=await certificatePdf(certificate),pages=(await PDFDocument.load(bytes)).getPageCount(),items=[];
  for(let page=1;page<=pages;page++)items.push(...(await pdfTextItems(bytes,page)));
  return {pages,items,text:items.map(item=>item.text).join(" ")};
}
test("a certificate reads as plain words, and the same envelope always gives the same file",async()=>{
  const {pages,text}=await read(sample);assert.equal(pages,1);
  for(const part of ["Certificate of completion","The person below signed these documents electronically.","Sam Rivera","Dec 28, 2026, 09:03:05 UTC","1 page",sha("a"),sha("b"),"Page 1 of 1","not a qualified electronic signature certificate"])assert.ok(text.includes(part),part);
  assert.equal(/Signing order|Access code|question mark/.test(text),false,"only what applies");
  assert.deepEqual(await certificatePdf(sample),await certificatePdf(sample));
});
test("names print in the letters people use, and a letter the font lacks is owned up to",async()=>{
  const names=["Łukasz Żółć","Дмитрий Иванов","Ελένη Παπαδοπούλου","Nguyễn Thị Hạnh","Zoë O’Neill"],{text}=await read({...sample,people:names.map(person)});
  // A name in two alphabets is written in two parts, side by side.
  for(const name of names)assert.ok(text.replaceAll(" ","").includes(name.replaceAll(" ","")),name);
  assert.equal(text.includes("question mark"),false);
  const other=(await read({...sample,people:[person("田中 Taro")]})).text;assert.ok(other.includes("?? Taro"));assert.ok(other.includes("appear as a question mark"));
});
test("ten people and ten long file names stay inside the page",async()=>{
  const {pages,items,text}=await read({...sample,title:"W".repeat(160),people:Array.from({length:10},(_,i)=>({...person("W".repeat(100)),email:`${"w".repeat(170)}${i}@client.test`,code:true})),documents:Array.from({length:10},()=>({...file,name:`${"Long name ".repeat(18)}.pdf`,pages:50}))});
  assert.ok(pages>3);assert.ok(text.includes(`Page ${pages} of ${pages}`));
  assert.ok(items.every(item=>item.x>=47&&item.x+item.width<=549&&item.baseline>40&&item.baseline<820));
  assert.equal(items.filter(item=>item.text.includes("Signed file")).length,10);
});
test("lines break between words, and inside a word only when it is wider than the line",()=>{
  const measure=(text:string)=>[...text].length;
  assert.deepEqual(wrap("one two three",7,measure),["one two","three"]);assert.deepEqual(wrap("abcdefghij kl",4,measure),["abcd","efgh","ij","kl"]);assert.deepEqual(wrap("  a\n b ",9,measure),["a b"]);assert.deepEqual(wrap("",9,measure),[""]);
});
