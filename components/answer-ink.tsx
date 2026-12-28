"use client";
import { formatCalendarDay } from "@/lib/dates";
import { isDrawing,parseDrawing } from "@/lib/drawing";
import { fitText,SIDE,textWidth,type Box } from "@/lib/field-text";
import type { Field } from "@/lib/model";

// Times Italic as wide as the signed PDF sets it. The font on the device may be a little different.
let measure:CanvasRenderingContext2D|null|undefined;
export const SCRIPT="italic 100px 'Times New Roman', Tinos, 'Liberation Serif', Times, serif";
function scriptWidth(text:string){
 measure??=document.createElement("canvas").getContext("2d");if(!measure)return textWidth(text);
 measure.font=SCRIPT;return measure.measureText(text).width/100;
}
/** An answer the way server/pdf.ts writes it into the signed file: same box, same size, same place. */
export function AnswerInk({type,value,box}:{type:Field["type"];value:string|boolean|undefined;box:Box}){
 if(!value)return null;
 const {width,height}=box;
 const content=()=>{
  if(typeof value==="string"&&isDrawing(value))return parseDrawing(value).map((stroke,index)=><polyline key={index} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" points={stroke.map(([x,y])=>`${x*width},${(1-y)*height}`).join(" ")}/>);
  const text=value===true?"X":type==="date"?formatCalendarDay(String(value)):String(value);
  if(type==="text"||type==="name"){
   const {size,lines,lead}=fitText(text,box),last=Math.max(2,(height-size-(lines.length-1)*lead)/2);
   return lines.map((line,index)=><text key={index} x={SIDE} y={height-last-(lines.length-1-index)*lead} fontSize={size}>{line}</text>);
  }
  const script=type==="signature"||type==="initials",size=Math.min(type==="signature"?22:12,height-4,(width-2*SIDE)/Math.max(script?scriptWidth(text):textWidth(text),1));
  return <text x={SIDE} y={height-Math.max(2,(height-size)/2)} fontSize={size} data-script={script||undefined}>{text}</text>;
 };
 return <svg className="answer-ink" viewBox={`0 0 ${width} ${height}`} aria-hidden="true" preserveAspectRatio="none">{content()}</svg>;
}
