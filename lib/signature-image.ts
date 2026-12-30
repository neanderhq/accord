import { unzlibSync } from "fflate";
import type { Box } from "./field-text";
export const IMAGE_PREFIX="image:v1:";
export const SIGNATURE_FILE_BYTES=128*1024;
// 200 fields × (4096 base64 characters + prefix/JSON keys) stays below 1 MiB.
export const SIGNATURE_IMAGE_BYTES=3*1024;
export const SIGNATURE_IMAGE_HELP="PNG or JPEG, up to 128 KiB (131,072 bytes) and 2048 × 2048 pixels. Converted to a small PNG; review the preview before using it.";
export const isSignatureImage=(value:unknown):boolean=>typeof value==="string"&&value.startsWith(IMAGE_PREFIX);
const invalid=()=>new Error("This picture couldn’t be read. Choose a valid PNG or JPEG signature.");
const u32=(b:Uint8Array,p:number)=>new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(p);
function dimensions(width:number,height:number,limit:number){if(!width||!height||width>limit||height>limit)throw new Error(`Choose a picture no larger than ${limit} × ${limit} pixels.`);return {width,height};}
/** Inspect dimensions before giving compressed input to a raster decoder. Never accept SVG or URLs. */
export function signatureSource(bytes:Uint8Array,type:string){
 if(bytes.length>SIGNATURE_FILE_BYTES)throw new Error("This file is too large. Choose a PNG or JPEG up to 128 KiB (131,072 bytes).");
 if(type==="image/png"&&bytes.length>=33&&[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n)&&String.fromCharCode(...bytes.subarray(12,16))==="IHDR")return dimensions(u32(bytes,16),u32(bytes,20),2048);
 if(type==="image/jpeg"&&bytes[0]===255&&bytes[1]===216&&bytes.at(-2)===255&&bytes.at(-1)===217){
  for(let p=2;p+4<bytes.length;){
   if(bytes[p++]!==255)throw invalid();while(bytes[p]===255)p++;
   const marker=bytes[p++],length=(bytes[p]<<8)|bytes[p+1];
   if(marker===218||length<2||p+length>bytes.length)break;
   if([192,193,194].includes(marker)&&length>=8)return dimensions((bytes[p+5]<<8)|bytes[p+6],(bytes[p+3]<<8)|bytes[p+4],2048);
   p+=length;
  }
 }
 throw invalid();
}
function crc(bytes:Uint8Array){let n=0xffffffff;for(const byte of bytes){n^=byte;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);}return (n^0xffffffff)>>>0;}
/** Validate the entire normalized PNG, including CRCs, bounded decompression and scanlines.
 * Only canvas RGB/RGBA, non-interlaced PNGs are persisted. No metadata/animation/external content. */
export function parseSignatureImage(value:string){
 if(!isSignatureImage(value)||value.length>IMAGE_PREFIX.length+22+4096)throw invalid();
 const data=value.slice(IMAGE_PREFIX.length),match=/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
 if(!match||match[1].length%4)throw invalid();
 let bytes:Uint8Array;try{bytes=Uint8Array.from(atob(match[1]),c=>c.charCodeAt(0));}catch{throw invalid();}
 if(bytes.length>SIGNATURE_IMAGE_BYTES)throw invalid();
 const {width,height}=signatureSource(bytes,"image/png");dimensions(width,height,512);
 let p=8,channels=0,ended=false,started=false;const parts:Uint8Array[]=[];
 while(p+12<=bytes.length){
  const length=u32(bytes,p),end=p+12+length;if(end>bytes.length)throw invalid();
  const type=String.fromCharCode(...bytes.subarray(p+4,p+8));
  if(crc(bytes.subarray(p+4,end-4))!==u32(bytes,end-4))throw invalid();
  if(p===8){if(type!=="IHDR"||length!==13||bytes[p+16]!==8||![2,6].includes(bytes[p+17])||bytes[p+18]||bytes[p+19]||bytes[p+20])throw invalid();channels=bytes[p+17]===6?4:3;}
  else if(type==="IDAT"){if(ended)throw invalid();started=true;parts.push(bytes.subarray(p+8,end-4));}
  else if(type==="IEND"){if(length||end!==bytes.length||!started)throw invalid();ended=true;}
  else if(type!=="sRGB"||started||length!==1||bytes[p+8]>3)throw invalid();
  p=end;
 }
 if(!ended||p!==bytes.length)throw invalid();
 const packed=new Uint8Array(parts.reduce((n,b)=>n+b.length,0));let offset=0;for(const part of parts){packed.set(part,offset);offset+=part.length;}
 const expected=height*(1+width*channels);
 // One extra byte detects a too-long stream without an unbounded allocation.
 const raw=unzlibSync(packed,{out:new Uint8Array(expected+1)});
 if(raw.length!==expected)throw invalid();
 let a=1,b=0;for(const byte of raw){a=(a+byte)%65521;b=(b+a)%65521;}
 if(packed.length<6||u32(packed,packed.length-4)!==((b*65536+a)>>>0))throw invalid();
 for(let row=0;row<height;row++)if(raw[row*(1+width*channels)]>4)throw invalid();
 return {data,bytes,width,height};
}
export function imageFit(image:Box,box:Box){const scale=Math.min(Math.max(1,box.width-6)/image.width,Math.max(1,box.height-6)/image.height),width=image.width*scale,height=image.height*scale;return {width,height,x:(box.width-width)/2,y:(box.height-height)/2};}
