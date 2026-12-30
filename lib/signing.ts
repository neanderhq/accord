import { isSignatureImage,parseSignatureImage } from "./signature-image";
import { DRAW_PREFIX,isDrawing } from "./drawing";
import { displayedBox,SIDE,tooLong,type Box } from "./field-text";
import { bySender,TYPABLE,type Field,type Geometry } from "./model";
import { placeOnPage } from "./page-place";
export type Point=[number,number];
/** A signature or initials the signer made once: typed text with the full name it comes from, strokes in points of the drawing pad from its lower left, or a normalized raster. */
export type Mark={text:string;name?:string}|{strokes:Point[][]}|{image:string};
export type Marks={signature?:Mark;initials?:Mark};
export type Answers=Record<string,string|boolean>;
type SigningDocument={id:string;name:string;geometry:Geometry[]};
export const typable=(text:string)=>TYPABLE.test(text);
export const initialsOf=(name:string)=>name.trim().split(/\s+/).filter(Boolean).map(part=>[...part][0].toUpperCase()).join("").slice(0,6);

/** Top to bottom, the way a person reads the documents. */
export function inReadingOrder(fields:Field[],documents:SigningDocument[]):Field[]{
 const at=(field:Field)=>{
  const index=documents.findIndex(document=>document.id===field.documentId),page=documents[index]?.geometry[field.page];
  const {top,left}=page?placeOnPage(field,page):{top:0,left:0};
  return [index,field.page,top,left];
 };
 return fields.map(field=>({field,key:at(field)})).sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]||a.key[2]-b.key[2]||a.key[3]-b.key[3]).map(({field})=>field);
}

/** Why an answer can’t be used, or null. An empty answer is not a mistake yet. */
export function answerProblem(field:Field,value:string|boolean|undefined,rotation=0):string|null{
 if(typeof value!=="string"||!value||isDrawing(value))return null;
 if((field.type==="signature"||field.type==="initials")&&isSignatureImage(value)){
  try{parseSignatureImage(value);return null;}catch{return "This signature picture couldn’t be read. Upload it again.";}
 }
 if(!typable(value))return "Use Western European characters. Letters with accents are fine.";
 return field.type==="text"?tooLong(value,displayedBox(field,rotation)):null;
}
/** Why the text that the sender filled in can’t be sent, or null. */
export const senderTextProblem=(field:Field,rotation=0)=>!bySender(field)?null:field.value!.trim()?answerProblem(field,field.value,rotation):"Type the text that goes here.";
/** Fields that keep the signer from finishing: required and empty, or filled in wrongly. */
export function openFields(fields:Field[],answers:Answers,rotation:(field:Field)=>number):Field[]{
 return fields.filter(field=>{
  const value=answers[field.id],empty=typeof value==="string"?!value.trim():!value;
  return field.required&&empty||!!answerProblem(field,value,rotation(field));
 });
}

// Below the 300 points a stroke may have, as every stroke also keeps its last point.
const most=280;
/** The drawing as this field stores it: cut to its ink, in its own proportions, and small enough to use in every field. */
export function drawingFor(strokes:Point[][],box:Box):string{
 const all=strokes.flat(),total=all.length,step=Math.max(1,Math.ceil(total/most));
 const xs=all.map(([x])=>x),ys=all.map(([,y])=>y),left=Math.min(...xs),low=Math.min(...ys);
 const inner={width:Math.max(1,box.width-2*SIDE),height:Math.max(1,box.height-2*SIDE)};
 const scale=Math.min(inner.width/Math.max(1,Math.max(...xs)-left),inner.height/Math.max(1,Math.max(...ys)-low));
 const rest=(box.height-(Math.max(...ys)-low)*scale)/2,round=(value:number)=>Math.min(1,Math.max(0,Math.round(value*1e4)/1e4));
 const kept=strokes.map(stroke=>stroke.filter((_,index)=>index%step===0||index===stroke.length-1)).filter(stroke=>stroke.length>1);
 return DRAW_PREFIX+JSON.stringify(kept.map(stroke=>stroke.map(([x,y])=>[round((SIDE+(x-left)*scale)/box.width),round((rest+(y-low)*scale)/box.height)])));
}
export const answerFrom=(mark:Mark,field:Field,rotation=0)=>"text" in mark?mark.text:"image" in mark?mark.image:drawingFor(mark.strokes,displayedBox(field,rotation));
