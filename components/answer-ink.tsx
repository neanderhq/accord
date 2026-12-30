"use client";
import { imageFit,isSignatureImage,parseSignatureImage } from "@/lib/signature-image";
import { formatCalendarDay } from "@/lib/dates";
import { isDrawing,parseDrawing } from "@/lib/drawing";
import { displayedBox,fitText,SIDE,textWidth,type Box } from "@/lib/field-text";
import type { Field,Geometry } from "@/lib/model";
import { placeOnPage } from "@/lib/page-place";
import { placeScript,scriptSize } from "@/lib/script-font";

/** An answer the way server/pdf.ts writes it into the signed file: same box, same size, same place. */
export function AnswerInk({type,value,box}:{type:Field["type"];value:string|boolean|undefined;box:Box}){
 if(!value)return null;
 const {width,height}=box;
 if((type==="signature"||type==="initials")&&typeof value==="string"&&isSignatureImage(value)){try{const image=parseSignatureImage(value),fit=imageFit(image,box);return <svg className="answer-ink" viewBox={`0 0 ${width} ${height}`} aria-hidden="true" preserveAspectRatio="none"><image href={image.data} x={fit.x} y={fit.y} width={fit.width} height={fit.height}/></svg>;}catch{return null;}}
 const content=()=>{
  if(typeof value==="string"&&isDrawing(value))return parseDrawing(value).map((stroke,index)=><polyline key={index} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" points={stroke.map(([x,y])=>`${x*width},${(1-y)*height}`).join(" ")}/>);
  const text=value===true?"X":type==="date"?formatCalendarDay(String(value)):String(value);
  if(type==="text"||type==="name"){
   const {size,lines,lead}=fitText(text,box),last=Math.max(2,(height-size-(lines.length-1)*lead)/2);
   return lines.map((line,index)=><text key={index} x={SIDE} y={height-last-(lines.length-1-index)*lead} fontSize={size}>{line}</text>);
  }
  if(type==="signature"||type==="initials"){
   const line=placeScript(text,box,scriptSize(type));
   return <text x={line.x} y={height-line.y} fontSize={line.size} wordSpacing={line.word} letterSpacing={line.letter} data-script="">{line.text}</text>;
  }
  const size=Math.min(12,height-4,(width-2*SIDE)/Math.max(textWidth(text),1));
  return <text x={SIDE} y={height-Math.max(2,(height-size)/2)} fontSize={size}>{text}</text>;
 };
 return <svg className="answer-ink" viewBox={`0 0 ${width} ${height}`} aria-hidden="true" preserveAspectRatio="none">{content()}</svg>;
}
/** Text that the sender filled in, where it is printed on the page. */
export function SenderText({field,page}:{field:Field;page:Geometry}){
 const {left,top,width,height}=placeOnPage(field,page);
 return <div className="sender-text" role="img" aria-label={`${field.value}. Filled in by the sender`} title="Filled in by the sender" style={{left:`${left*100}%`,top:`${top*100}%`,width:`${width*100}%`,height:`${height*100}%`}}><AnswerInk type="text" value={field.value} box={displayedBox(field,page.rotation)}/></div>;
}
