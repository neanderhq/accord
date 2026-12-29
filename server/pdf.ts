import { PDFDocument, PDFName, PDFArray, type PDFRef, StandardFonts, rgb, degrees } from "pdf-lib";
import { imageFit,isSignatureImage,parseSignatureImage } from "../lib/signature-image";
import { isDrawing,parseDrawing } from "../lib/drawing";
import { hash } from "./crypto";
import { AppError } from "./errors";
import { fitText } from "../lib/field-text";
import { placeScript,scriptSize } from "../lib/script-font";
import { drawScript,embedScript } from "./script-font";
import { formatCalendarDay } from "../lib/dates";
import { PDF_COPY, type Field } from "../lib/model";
import { tidyPages } from "./pdf-pages";
import { readPdf } from "./pdf-read";
import { fixMarks } from "./pdf-marks";
import { PdfRefused, cleanDocument, dropUnused, packStreams, refuseUnsafe, type Refusal } from "./pdf-safety";
export const MAX_BYTES = 8 * 1024 * 1024;
// One sentence for each reason, so the sender knows what to do with the file.
const refusals: Record<Refusal, (file: string) => string> = {
  password: file => `${file} is protected with a password or locked against changes. Save a copy without the protection and upload that.`,
  signed: file => `${file} already has a digital signature. Adding signatures here would break it, so upload the version from before it was signed.`,
  xfa: file => `${file} is an XFA form, which only Adobe Acrobat can show. Print it to a new PDF and upload that.`,
  script: file => `${file} contains a script. Print it to a new PDF and upload that.`,
  action: file => `${file} contains an action that starts by itself or opens another program. Print it to a new PDF and upload that.`,
  files: file => `${file} has other files, sound or video inside it. Save a copy without them and upload that.`,
  size: file => `${file} is larger than 8 MB. Make it smaller or split it.`,
  pages: file => `${file} has more than 50 pages. Split it into shorter files.`,
  geometry: file => `${file} has a page size that can’t be used here. Print it to a new PDF and upload that.`,
  marks: file => `${file} has a form box or comment that can’t be shown exactly as it is. Print it to a new PDF and upload that.`,
  complex: file => `${file} has too much on its pages to check. Print it to a new PDF or split it, and upload that.`,
  damaged: file => `${file} is damaged or not a PDF. Open it on your computer, save it as a new PDF and upload that.`,
};
function open(bytes: Uint8Array) {
  const {pdf,exact,unpacker}=readPdf(bytes);
  refuseUnsafe(pdf.context);
  const {geometry,changed}=tidyPages(pdf,unpacker);
  return {pdf,geometry,exact:exact && !changed};
}
/**
 * Checks an uploaded PDF and returns the bytes to preview and sign. Those are the uploaded bytes
 * unless something in the file must first become part of the page or be left out; `converter`
 * then says what was done, and the caller keeps the uploaded file beside the prepared one.
 */
export async function preparePdf(bytes: Uint8Array,name?: string) {
  const file=name?`“${name}”`:"This PDF";
  try {
    if(bytes.length>MAX_BYTES) throw new PdfRefused("size");
    const {pdf,geometry,exact}=open(bytes);
    const marks=await fixMarks(pdf),rest=cleanDocument(pdf);
    if(exact && !marks.changed && !rest.changed) return {bytes:Buffer.from(bytes),geometry,sha256:hash(bytes),size:bytes.length,converter:""};
    dropUnused(pdf.context); packStreams(pdf.context);
    const prepared=Buffer.from(await pdf.save({updateFieldAppearances:false,addDefaultPage:false}));
    if(prepared.length>MAX_BYTES) throw new PdfRefused("size");
    // The prepared copy must pass the same check and must need no further change.
    const again=open(prepared);
    if(!again.exact) throw new PdfRefused("damaged");
    if((await fixMarks(again.pdf)).changed || cleanDocument(again.pdf).changed || JSON.stringify(again.geometry)!==JSON.stringify(geometry)) throw new PdfRefused("marks");
    const converter=[PDF_COPY,...(marks.marks?["marks"]:[]),...(marks.notes?["notes"]:[]),...(marks.removed||rest.removed?["links"]:[])].join("+");
    return {bytes:prepared,geometry,sha256:hash(prepared),size:prepared.length,converter};
  } catch(e) {
    const reason=e instanceof PdfRefused?e.reason:e instanceof Error&&/cannot encode/.test(e.message)?"marks":"damaged";
    throw new AppError(400,"PDF_INVALID",refusals[reason](file));
  }
}
export async function inspectPdf(bytes: Uint8Array) {
  const {geometry,sha256,size}=await preparePdf(bytes);
  return {geometry,sha256,size};
}
// Documents uploaded before the stricter reading may need the more forgiving one.
async function openForSigning(bytes: Uint8Array) {
  try { return readPdf(bytes).pdf; } catch(e) { if(!(e instanceof PdfRefused)) throw e; return PDFDocument.load(bytes,{updateMetadata:false}); }
}
export async function flatten(bytes: Uint8Array, fields: Field[], values: Record<string,string|boolean>) {
  const pdf=await openForSigning(bytes);
  const font=await pdf.embedFont(StandardFonts.Helvetica);
  let script:PDFRef|undefined;
  for (const f of fields) {
    const v=values[f.id]; if(v === undefined || v === false || v === "") continue;
    const page=pdf.getPage(f.page);
    const rotationValue=((page.getRotation().angle%360)+360)%360;
    if((f.type==="signature"||f.type==="initials")&&typeof v==="string"&&isSignatureImage(v)){
      const image=parseSignatureImage(v),placement=textPlacement(f,rotationValue),fit=imageFit(image,placement);
      page.drawImage(await pdf.embedPng(image.bytes),{...placement.point(fit.x,fit.y),width:fit.width,height:fit.height,rotate:degrees(rotationValue)});
      continue;
    }
    if(typeof v==="string" && isDrawing(v)) {
      const placement=textPlacement(f,rotationValue);
      // drawn:v1 already stores bottom-origin y, as required by textPlacement.
      for(const stroke of parseDrawing(v))for(let i=1;i<stroke.length;i++)page.drawLine({start:placement.point(stroke[i-1][0]*placement.width,stroke[i-1][1]*placement.height),end:placement.point(stroke[i][0]*placement.width,stroke[i][1]*placement.height),thickness:1.5,color:rgb(.08,.14,.23)});
      continue;
    }
    const text=v === true ? "X" : f.type === "date" ? formatCalendarDay(String(v)) : String(v);
    const rotation=((page.getRotation().angle%360)+360)%360;
    const placement=textPlacement(f,rotation);
    if(f.type==="text"||f.type==="name") {
      const {size,lines,lead}=fitText(text,placement);
      const last=Math.max(2,(placement.height-size-(lines.length-1)*lead)/2);
      lines.forEach((line,i)=>page.drawText(line,{...placement.point(3,last+(lines.length-1-i)*lead),size,font,rotate:degrees(rotation),color:rgb(.08,.14,.23)}));
      continue;
    }
    if(f.type==="signature"||f.type==="initials") {
      const line=placeScript(text,placement,scriptSize(f.type));
      drawScript(page,script??=await embedScript(pdf),line,placement.point(line.x,line.y),rotation);
      continue;
    }
    const width=font.widthOfTextAtSize(text, 1);
    const size=Math.min(12, placement.height-4, (placement.width-6)/Math.max(width,1));
    const baseline=Math.max(2,(placement.height-size)/2);
    const origin=placement.point(3,baseline);
    page.drawText(text,{...origin,size,font,rotate:degrees(rotation),color:rgb(.08,.14,.23) });
  }
  if(pdf.catalog.has(PDFName.of("AcroForm"))) pdf.getForm().flatten();
  // pdf-lib can create empty annotation arrays while drawing text. Clean only
  // those empty arrays in this new output; retain any actual annotations.
  for(const page of pdf.getPages()) {
    const annotations=page.node.lookupMaybe(PDFName.of("Annots"),PDFArray);
    if(annotations?.size()===0) page.node.delete(PDFName.of("Annots"));
  }
  return Buffer.from(await pdf.save());
}
export async function syntheticPdf(title: string, landscape=false) {
  const pdf=await PDFDocument.create(); const page=pdf.addPage(landscape ? [792,612] : [595.28,841.89]); const f=await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText("SYNTHETIC / DEVELOPMENT ONLY",{x:48,y:page.getHeight()-52,size:10,font:f,color:rgb(.2,.35,.65)});
  page.drawText(title,{x:48,y:page.getHeight()-102,size:22,font:f});
  ["This sample document contains no customer information.","Prepared for Avery Morgan and Jordan Lee.","Review the terms and complete your assigned fields.","No legal or certification claim is made by this demonstration."].forEach((s,i)=>page.drawText(s,{x:48,y:page.getHeight()-150-i*28,size:11,font:f}));
  return Buffer.from(await pdf.save());
}

// Field rectangles use unrotated PDF points; text follows the displayed page orientation.
export function textPlacement(f: Pick<Field,"x"|"y"|"width"|"height">, rotation:number) {
  const {x,y,width:w,height:h}=f;
  return {width:rotation%180?h:w,height:rotation%180?w:h,point:(u:number,v:number)=>{
    if(rotation===90) return {x:x+w-v,y:y+u};
    if(rotation===180) return {x:x+w-u,y:y+h-v};
    if(rotation===270) return {x:x+v,y:y+h-u};
    return {x:x+u,y:y+v};
  }};
}
