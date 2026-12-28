import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PDFDocument, degrees } from "pdf-lib";
import type { Field } from "../../lib/model";
import { DRAW_PREFIX } from "../../lib/drawing";

type Point = [number, number];
type Strokes = Point[][];
type RasterCanvas = {width:number; height:number; getContext(kind:"2d"):{getImageData(x:number,y:number,width:number,height:number):{data:Uint8ClampedArray};drawImage(image:unknown,x:number,y:number):void}};
type CanvasModule = {DOMMatrix:unknown; ImageData:unknown; Path2D:unknown;createCanvas(width:number,height:number):RasterCanvas;loadImage(bytes:Buffer):Promise<unknown>};
export type ScreenMark = { field: Field; strokes: Strokes; rect: { x:number; y:number; width:number; height:number } };

// Fictional, deliberately asymmetric screen coordinates (top-left origin).
// Four different marks distinguish both people, initials/signatures and all mirrors.
export const screenMarks: Strokes[] = [
 [[[.12,.18],[.12,.78],[.48,.78]],[[.12,.18],[.76,.34],[.40,.52]]],
 [[[.18,.22],[.70,.22],[.18,.74],[.48,.74]],[[.76,.62],[.82,.82]]],
 [[[.14,.72],[.32,.16],[.52,.72]],[[.23,.50],[.68,.50],[.82,.28]]],
 [[[.20,.18],[.20,.80],[.72,.80],[.72,.58]],[[.20,.40],[.52,.26]]],
];

// Reproduce the pad's persistence boundary, not the PDF implementation.
export function drawnValue(strokes: Strokes) {
 return DRAW_PREFIX+JSON.stringify(strokes.map(stroke=>stroke.map(([x,y])=>[x,1-y])));
}

async function renderer() {
 // Use PDF.js's already locked optional canvas dependency; no new runtime dependency.
 const rootRequire=createRequire(path.resolve("package.json"));
 const canvas=createRequire(rootRequire.resolve("pdfjs-dist/package.json"))("@napi-rs/canvas") as CanvasModule;
 Object.assign(globalThis,{DOMMatrix:canvas.DOMMatrix,ImageData:canvas.ImageData,Path2D:canvas.Path2D});
 const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
 return {canvas,pdfjs,standardFontDataUrl:path.dirname(rootRequire.resolve("pdfjs-dist/package.json"))+"/standard_fonts/"};
}

export async function signingPdfFixture(rotations:number[], documentId:string, recipientIds:string[]) {
 const pdf=await PDFDocument.create();
 for(const rotation of rotations) {
  const page=pdf.addPage([700,900]);
  page.setCropBox(30,40,600,760);
  page.setRotation(degrees(rotation));
 }
 const bytes=Buffer.from(await pdf.save());
 const {pdfjs}=await renderer();
 const task=pdfjs.getDocument({data:new Uint8Array(bytes)});
 const doc=await task.promise;
 const marks:ScreenMark[]=[];
 try {
  for(let page=0;page<rotations.length;page++) {
   const viewport=(await doc.getPage(page+1)).getViewport({scale:1});
   recipientIds.forEach((recipientId,person)=>{
    for(const type of ["signature","initials"] as const) {
     const rect={x:type==="signature"?65:330,y:110+person*190,width:type==="signature"?210:95,height:70};
     // The signing screen uses PDF.js viewport coordinates. Invert that public
     // transform for fixtures, independently of server textPlacement().
     const a=viewport.convertToPdfPoint(rect.x,rect.y),b=viewport.convertToPdfPoint(rect.x+rect.width,rect.y+rect.height);
     const field:Field={id:randomUUID(),documentId,recipientId,type,page,x:Math.min(a[0],b[0]),y:Math.min(a[1],b[1]),width:Math.abs(b[0]-a[0]),height:Math.abs(b[1]-a[1]),required:true};
     marks.push({field,rect,strokes:screenMarks[person*2+(type==="initials"?1:0)]});
    }
   });
  }
 } finally {await task.destroy();}
 return {bytes,marks,fields:marks.map(mark=>mark.field),values:Object.fromEntries(marks.map(mark=>[mark.field.id,drawnValue(mark.strokes)]))};
}

type Mask = { width:number; height:number; pixels:Uint8Array };
function inkMask(data:Uint8ClampedArray,width:number,height:number):Mask {
 const pixels=new Uint8Array(width*height);
 for(let i=0;i<pixels.length;i++)pixels[i]=data[i*4+3]>100&&data[i*4]<150&&data[i*4+1]<150&&data[i*4+2]<150?1:0;
 return {width,height,pixels};
}
function coverage(from:Mask,to:Mask) {
 let total=0,matched=0;
 for(let y=0;y<from.height;y++)for(let x=0;x<from.width;x++)if(from.pixels[y*from.width+x]) {
  total++;
  let found=false;
  // One PDF point of anti-aliasing tolerance, not enough to hide a displacement.
  for(let dy=-2;dy<=2&&!found;dy++)for(let dx=-2;dx<=2;dx++)if(x+dx>=0&&x+dx<to.width&&y+dy>=0&&y+dy<to.height&&to.pixels[(y+dy)*to.width+x+dx]){found=true;break;}
  if(found)matched++;
 }
 return total?matched/total:0;
}
function similarity(a:Mask,b:Mask) {return Math.min(coverage(a,b),coverage(b,a));}

export async function assertPdfMatchesScreen(bytes:Uint8Array,marks:ScreenMark[]) {
 const {canvas,pdfjs,standardFontDataUrl}=await renderer();
 const task=pdfjs.getDocument({data:new Uint8Array(bytes),standardFontDataUrl});
 const doc=await task.promise;
 try {
  for(let index=0;index<doc.numPages;index++) {
   const page=await doc.getPage(index+1),viewport=page.getViewport({scale:2});
   const actual=canvas.createCanvas(viewport.width,viewport.height),context=actual.getContext("2d");
   await page.render({canvas:actual as unknown as HTMLCanvasElement,canvasContext:context as unknown as CanvasRenderingContext2D,viewport}).promise;
   const observed=inkMask(context.getImageData(0,0,actual.width,actual.height).data,actual.width,actual.height);
   const expected=async(flipX=false,flipY=false)=>{
    const paths=marks.filter(mark=>mark.field.page===index).flatMap(({rect,strokes})=>strokes.map(stroke=>`<path d="${stroke.map(([x,y],i)=>`${i?"L":"M"}${rect.x+(flipX?1-x:x)*rect.width} ${rect.y+(flipY?1-y:y)*rect.height}`).join(" ")}"/>`)).join("");
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${actual.width}" height="${actual.height}" viewBox="0 0 ${viewport.width/2} ${viewport.height/2}"><g fill="none" stroke="#14243b" stroke-width="1.5">${paths}</g></svg>`;
    const target=canvas.createCanvas(actual.width,actual.height),ctx=target.getContext("2d");
    ctx.drawImage(await canvas.loadImage(Buffer.from(svg)),0,0);
    return inkMask(ctx.getImageData(0,0,target.width,target.height).data,target.width,target.height);
   };
   const scores={screen:similarity(observed,await expected()),horizontal:similarity(observed,await expected(true)),vertical:similarity(observed,await expected(false,true)),rotated180:similarity(observed,await expected(true,true))};
   assert.ok(scores.screen>.98,`page ${index+1}, rotation ${page.rotate}: PDF ink must match independent screen SVG orientation AND absolute placement: ${JSON.stringify(scores)}`);
   for(const mirror of ["horizontal","vertical","rotated180"] as const)assert.ok(scores[mirror]<.8,`asymmetric fixture must distinguish ${mirror}: ${JSON.stringify(scores)}`);
   // Check every field separately: aggregate coverage must not hide lost initials.
   const expectedMask=await expected();
   for(const mark of marks.filter(mark=>mark.field.page===index)) {
    const crop=(mask:Mask):Mask=>{
     const {x,y,width,height}=mark.rect,w=width*2,h=height*2,pixels=new Uint8Array(w*h);
     for(let row=0;row<h;row++)pixels.set(mask.pixels.subarray((y*2+row)*mask.width+x*2,(y*2+row)*mask.width+x*2+w),row*w);
     return {width:w,height:h,pixels};
    };
    assert.ok(similarity(crop(observed),crop(expectedMask))>.98,`${mark.field.id}: missing, moved or altered mark`);
   }
  }
 } finally {await task.destroy();}
}

export async function assertTypedPdfMatchesScreen(bytes:Uint8Array,marks:ScreenMark[],values:Record<string,string>) {
 const {pdfjs,standardFontDataUrl}=await renderer();
 const task=pdfjs.getDocument({data:new Uint8Array(bytes),standardFontDataUrl});
 const doc=await task.promise;
 try {
  for(let index=0;index<doc.numPages;index++) {
   const page=await doc.getPage(index+1),viewport=page.getViewport({scale:1});
   const items=(await page.getTextContent()).items.filter(item=>"str" in item&&item.str.trim());
   const assigned=marks.filter(mark=>mark.field.page===index);
   assert.equal(items.length,assigned.length);
   for(const {field,rect} of assigned) {
    const item=items.find(item=>"str" in item&&item.str===values[field.id]);
    assert.ok(item&&"transform" in item,`${field.type}: typed value must remain extractable`);
    const [a,b,c,d,x,y]=pdfjs.Util.transform(viewport.transform,item.transform);
    assert.ok(a>0&&d<0&&Math.abs(b)<.001&&Math.abs(c)<.001,"typed glyphs must remain upright and left-to-right on screen");
    assert.ok(x>=rect.x&&x<rect.x+10&&y>rect.y&&y<rect.y+rect.height,"typed baseline stays in its assigned screen rectangle");
    assert.ok(x+item.width<=rect.x+rect.width,"typed text fits its field");
   }
  }
 } finally {await task.destroy();}
}

// Text as a PDF reader finds it: size in points, and its box in displayed page points from the top left.
export async function pdfTextItems(bytes:Uint8Array,page=1) {
 const {pdfjs,standardFontDataUrl}=await renderer();
 const task=pdfjs.getDocument({data:new Uint8Array(bytes),standardFontDataUrl});
 try {
  const source=await (await task.promise).getPage(page),viewport=source.getViewport({scale:1});
  const {items}=await source.getTextContent();
  return items.flatMap(item=>{
   if(!("str" in item)||!item.str.trim())return [];
   const [a,b,,,x,y]=pdfjs.Util.transform(viewport.transform,item.transform);
   return [{text:item.str,size:Math.hypot(a,b),x,baseline:y,width:item.width}];
  });
 } finally {await task.destroy();}
}

/** Every page as the app's viewer paints it. */
export async function paintedPages(bytes:Uint8Array) {
 const {canvas,pdfjs,standardFontDataUrl}=await renderer();
 const task=pdfjs.getDocument({data:new Uint8Array(bytes),standardFontDataUrl,verbosity:0});
 const doc=await task.promise;
 try {
  const pages=[];
  for(let index=1;index<=doc.numPages;index++) {
   const page=await doc.getPage(index),viewport=page.getViewport({scale:1}),target=canvas.createCanvas(Math.round(viewport.width),Math.round(viewport.height)),context=target.getContext("2d");
   await page.render({canvas:target as unknown as HTMLCanvasElement,canvasContext:context as unknown as CanvasRenderingContext2D,viewport}).promise;
   pages.push({width:target.width,height:target.height,data:context.getImageData(0,0,target.width,target.height).data});
  }
  return pages;
 } finally {await task.destroy();}
}
