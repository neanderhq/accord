"use client";
import { useEffect,useRef,useState } from "react";
import { initialsOf,typable,type Mark,type Marks,type Point } from "@/lib/signing";
import { Button } from "./ui/button";
import { Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Tabs,TabsContent,TabsList,TabsTrigger } from "./ui/tabs";

const pad={width:640,height:200};
type Strokes=Point[][];
/** Strokes in the pad's own points, from its lower left, so the drawing keeps its proportions in any field. */
function DrawingPad({label,strokes,onChange}:{label:string;strokes:Strokes;onChange:(strokes:Strokes)=>void}){
 const canvas=useRef<HTMLCanvasElement>(null),current=useRef<Point[]|null>(null);
 const paint=(all:Strokes)=>{
  const context=canvas.current?.getContext("2d");if(!context)return;
  context.clearRect(0,0,pad.width,pad.height);context.strokeStyle="#14233b";context.lineWidth=4;context.lineCap=context.lineJoin="round";
  for(const stroke of all){context.beginPath();stroke.forEach(([x,y],index)=>index?context.lineTo(x,pad.height-y):context.moveTo(x,pad.height-y));context.stroke();}
 };
 useEffect(()=>paint(strokes),[strokes]);
 const at=(event:PointerEvent):Point=>{const box=canvas.current!.getBoundingClientRect(),inside=(value:number,most:number)=>Math.max(0,Math.min(most,value));return [inside((event.clientX-box.left)/box.width*pad.width,pad.width),inside((1-(event.clientY-box.top)/box.height)*pad.height,pad.height)];};
 const end=()=>{const stroke=current.current;current.current=null;if(stroke&&stroke.length>1)onChange([...strokes,stroke]);else paint(strokes);};
 return <div className="grid gap-2">
  <canvas ref={canvas} data-paper="" className="signature-pad" width={pad.width} height={pad.height} role="img" aria-label={label}
   onPointerDown={event=>{if(event.button)return;event.currentTarget.setPointerCapture(event.pointerId);current.current=[at(event.nativeEvent)];}}
   onPointerMove={event=>{const stroke=current.current;if(!stroke)return;const next=at(event.nativeEvent),last=stroke.at(-1)!;if(Math.hypot(next[0]-last[0],next[1]-last[1])<3)return;stroke.push(next);paint([...strokes,stroke]);}}
   onPointerUp={end} onPointerCancel={end}/>
  <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground"><span>Use your finger, a pen or the mouse.</span><Button type="button" variant="ghost" className="min-h-11" disabled={!strokes.length} onClick={()=>onChange([])}>Clear</Button></div>
 </div>;
}
function drawingProblem(strokes:Strokes,what:string){
 if(!strokes.length)return `Draw your ${what} first.`;
 const xs=strokes.flat().map(([x])=>x),ys=strokes.flat().map(([,y])=>y);
 if(Math.max(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys))<40)return `Draw your ${what} a little larger.`;
 return strokes.length>20?`Draw your ${what} with fewer strokes, or type it.`:"";
}
const typed=(mark?:Mark)=>mark&&"text" in mark?mark.text:undefined,drawn=(mark?:Mark)=>mark&&"strokes" in mark?mark.strokes:undefined;

/** Made once, used in every signature and initials field. Asks only for what this person's fields need. */
export function SignatureDialog({name,needs,marks,filled,onUse,onEmpty,onClose}:{name:string;needs:{signature:boolean;initials:boolean};marks:Marks;filled:boolean;onUse:(marks:Marks)=>void;onEmpty:()=>void;onClose:()=>void}){
 const usable=typable(name)?name:"";
 const [mode,setMode]=useState(drawn(marks.signature)??drawn(marks.initials)?"draw":"type");
 const [text,setText]=useState(typed(marks.signature)??usable),[letters,setLetters]=useState(typed(marks.initials)??initialsOf(usable)),[corrected,setCorrected]=useState(typed(marks.initials)!==undefined);
 const [strokes,setStrokes]=useState<Strokes>(drawn(marks.signature)??[]),[small,setSmall]=useState<Strokes>(drawn(marks.initials)??[]),[problem,setProblem]=useState<{part:string;text:string}|null>(null);
 const wrong=(part:string,message:string)=>{setProblem({part,text:message});document.getElementById(part)?.focus();};
 function use(){
  const next:Marks={...marks};
  if(mode==="type"){
   for(const [part,value,what] of [["signature-text",text,"name"],["signature-initials",letters,"initials"]] as const){
    if(part==="signature-text"?!needs.signature:!needs.initials)continue;
    if(!value.trim())return wrong(part,`Type your ${what}.`);
    if(!typable(value))return wrong(part,"Only Western European characters can be typed. Choose Draw instead.");
   }
   if(needs.signature)next.signature={text:text.trim()};
   if(needs.initials)next.initials={text:letters.trim()};
  }else{
   for(const [needed,value,what] of [[needs.signature,strokes,"signature"],[needs.initials,small,"initials"]] as const){
    const message=needed&&drawingProblem(value,what);if(message)return setProblem({part:what,text:message});
   }
   if(needs.signature)next.signature={strokes};
   if(needs.initials)next.initials={strokes:small};
  }
  onUse(next);
 }
 const message=(part:string)=>problem?.part===part&&<p id={`${part}-problem`} role="alert" className="text-sm text-destructive">{problem.text}</p>;
 const field=(id:string,label:string,value:string,change:(value:string)=>void,most:number)=><div className="grid gap-2"><Label htmlFor={id}>{label}</Label><Input id={id} className="h-11" autoComplete="off" maxLength={most} value={value} aria-invalid={problem?.part===id||undefined} aria-describedby={problem?.part===id?`${id}-problem`:undefined} onFocus={event=>event.target.select()} onChange={event=>{setProblem(null);change(event.target.value);}}/>{message(id)}</div>;
 const title=needs.signature?"Your signature":"Your initials";
 return <Dialog open onOpenChange={open=>{if(!open)onClose();}}><DialogContent onCloseAutoFocus={event=>event.preventDefault()} onOpenAutoFocus={event=>{const field=document.getElementById(needs.signature?"signature-text":"signature-initials") as HTMLInputElement|null;
  // The name is filled in already, so a phone does not need its keyboard yet.
  if(field&&(matchMedia("(pointer:fine)").matches||!field.value)){event.preventDefault();field.focus();}}}>
  <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{needs.signature?"Make it once. It is used wherever you sign.":"Make them once. They are used wherever they are needed."}</DialogDescription></DialogHeader>
  <form className="grid gap-5" noValidate onSubmit={event=>{event.preventDefault();use();}}>
   <Tabs value={mode} onValueChange={value=>{setMode(value);setProblem(null);}} className="gap-5">
    <TabsList className="grid w-full grid-cols-2 group-data-[orientation=horizontal]/tabs:h-12"><TabsTrigger value="type">Type</TabsTrigger><TabsTrigger value="draw">Draw</TabsTrigger></TabsList>
    <TabsContent value="type" className="grid gap-4">
     {needs.signature&&field("signature-text","Full name",text,value=>{setText(value);if(!corrected)setLetters(initialsOf(value));},100)}
     {needs.initials&&field("signature-initials","Initials",letters,value=>{setCorrected(true);setLetters(value);},10)}
     <div className="signature-preview" data-paper="" aria-hidden="true">{needs.signature&&<span>{text||" "}</span>}{needs.initials&&<span>{letters||" "}</span>}</div>
    </TabsContent>
    <TabsContent value="draw" className="grid gap-4">
     {needs.signature&&<div className="grid gap-2"><p className="text-sm font-medium">Signature</p><DrawingPad label="Draw your signature here" strokes={strokes} onChange={value=>{setProblem(null);setStrokes(value);}}/>{message("signature")}</div>}
     {needs.initials&&<div className="grid gap-2"><p className="text-sm font-medium">Initials</p><DrawingPad label="Draw your initials here" strokes={small} onChange={value=>{setProblem(null);setSmall(value);}}/>{message("initials")}</div>}
    </TabsContent>
   </Tabs>
   <DialogFooter>{filled&&<Button type="button" variant="ghost" className="sm:mr-auto min-h-11" onClick={onEmpty}>Remove from this field</Button>}<Button type="button" variant="outline" className="min-h-11" onClick={onClose}>Cancel</Button><Button type="submit" className="min-h-11">{needs.signature?"Use this signature":"Use these initials"}</Button></DialogFooter>
  </form>
 </DialogContent></Dialog>;
}
