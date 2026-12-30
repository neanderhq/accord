"use client";
import { useEffect,useRef,useState } from "react";
import { initialsOf,typable,type Mark,type Marks,type Point } from "@/lib/signing";
import { readSignatureImage } from "@/lib/read-signature-image";
import { SIGNATURE_IMAGE_HELP } from "@/lib/signature-image";
import { AnswerInk } from "./answer-ink";
import { Button } from "./ui/button";
import { Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { RadioGroup,RadioGroupItem } from "./ui/radio-group";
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
const untypable="Only Western European characters can be typed. Choose Draw instead.";
const typed=(mark?:Mark)=>mark&&"text" in mark?mark:undefined,drawn=(mark?:Mark)=>mark&&"strokes" in mark?mark.strokes:undefined;
/** The writing exactly as the document will have it. */
const Sample=({type,text}:{type:"signature"|"initials";text:string})=><span className="signature-sample" data-paper=""><AnswerInk type={type} value={typable(text)?text.trim():""} box={{width:220,height:44}}/></span>;

/** Asks for the kind of field that was pressed. The answer is then used in every field of that kind. */
export function SignatureDialog({kind,name,marks,filled,onUse,onEmpty,onClose}:{kind:"signature"|"initials";name:string;marks:Marks;filled:boolean;onUse:(marks:Marks)=>void;onEmpty:()=>void;onClose:()=>void}){
 const usable=typable(name)?name:"",signature=kind==="signature",made=typed(marks.signature);
 const [mode,setMode]=useState(marks[kind]&&"image" in marks[kind]?"upload":drawn(marks[kind])||!marks[kind]&&(drawn(marks.signature)||drawn(marks.initials))?"draw":"type");
 const [text,setText]=useState(made?.name??made?.text??usable),[letters,setLetters]=useState(typed(marks.initials)?.text??initialsOf(text));
 const [shows,setShows]=useState(made?.name&&made.text!==made.name?"initials":"name");
 const [strokes,setStrokes]=useState<Strokes>(drawn(marks[kind])??[]),[problem,setProblem]=useState("");
 const [image,setImage]=useState(()=>{const mark=marks[kind];return mark&&"image" in mark?mark.image:"";}),[loading,setLoading]=useState(false);
 const upload=useRef<HTMLInputElement>(null),generation=useRef(0);
 useEffect(()=>()=>{generation.current++;},[]);
 async function choose(file:File){
  const current=++generation.current;setProblem("");setImage("");setLoading(true);
  try{const next=await readSignatureImage(file);if(current===generation.current)setImage(next);}
  catch(error){if(current===generation.current)setProblem((error as Error).message);}
  finally{if(current===generation.current)setLoading(false);}
 }
 const input=useRef<HTMLInputElement>(null),value=signature?text:letters,what=signature?"signature":"initials";
 function use(){
  if(mode==="upload"){if(loading)return;if(!image)return setProblem(`Choose a picture of your ${what} first.`);return onUse({...marks,[kind]:{image}}); }
  if(mode==="draw"){
   const message=drawingProblem(strokes,what);if(message)return setProblem(message);
   return onUse({...marks,[kind]:{strokes}});
  }
  const message=!value.trim()?`Type your ${signature?"name":"initials"}.`:!typable(value)?untypable:"";
  if(message){setProblem(message);return input.current?.focus();}
  if(!signature)return onUse({...marks,initials:{text:letters.trim()}});
  // The initials follow the name, so an initials field needs no second question.
  onUse({signature:{text:shows==="initials"?letters:text.trim(),name:text.trim()},initials:marks.initials&&!("text" in marks.initials)?marks.initials:{text:letters}});
 }
 const change=(next:string)=>{setProblem("");if(signature){setText(next);setLetters(initialsOf(next));}else setLetters(next);};
 // Letters that can’t be written are named while typing, not only at the end.
 const said=problem||(mode==="type"&&!typable(value)?untypable:""),message=said&&<p id="signature-problem" role="alert" className="text-sm text-destructive">{said}</p>;
 return <Dialog open onOpenChange={open=>{if(!open)onClose();}}><DialogContent onCloseAutoFocus={event=>event.preventDefault()} onOpenAutoFocus={event=>{const field=input.current;
  // The name is filled in already, so a phone does not need its keyboard yet.
  if(field&&(matchMedia("(pointer:fine)").matches||!field.value)){event.preventDefault();field.focus();}}}>
  <DialogHeader><DialogTitle>{signature?"Your signature":"Your initials"}</DialogTitle><DialogDescription>{signature?"Make it once. It is used wherever you sign.":"Make them once. They are used wherever they are needed."}</DialogDescription></DialogHeader>
  <form className="grid gap-5" noValidate onSubmit={event=>{event.preventDefault();use();}}>
   <Tabs value={mode} onValueChange={value=>{generation.current++;setLoading(false);setMode(value);setProblem("");}} className="gap-5">
    <TabsList className="max-sm:grid max-sm:w-full max-sm:grid-cols-3 max-sm:group-data-[orientation=horizontal]/tabs:h-12"><TabsTrigger value="type">Type</TabsTrigger><TabsTrigger value="draw">Draw</TabsTrigger><TabsTrigger value="upload">Upload</TabsTrigger></TabsList>
    <TabsContent value="type" className="grid gap-5">
     <div className="grid gap-2"><Label htmlFor="signature-text">{signature?"Full name":"Initials"}</Label><Input ref={input} id="signature-text" className="h-11" autoComplete="off" maxLength={signature?100:10} value={value} aria-invalid={!!said||undefined} aria-describedby={said?"signature-problem":undefined} onFocus={event=>event.target.select()} onChange={event=>change(event.target.value)}/>{message}</div>
     {signature?<div className="grid gap-2"><p id="signature-shows" className="text-sm font-medium">Show in the document</p>
      <RadioGroup value={shows} onValueChange={setShows} aria-labelledby="signature-shows" className="gap-2">{([["name","Full name",text],["initials","Initials",letters]] as const).map(([id,label,sample])=><label key={id} className="signature-choice"><RadioGroupItem value={id} aria-label={label}/><span>{label}</span><Sample type="signature" text={sample}/></label>)}</RadioGroup></div>
     :<Sample type="initials" text={letters}/>}
    </TabsContent>
    <TabsContent value="draw" className="grid gap-2"><DrawingPad label={`Draw your ${what} here`} strokes={strokes} onChange={value=>{setProblem("");setStrokes(value);}}/>{message}</TabsContent>
    <TabsContent value="upload" className="grid gap-3">
     <p id="signature-upload-help" className="text-sm text-foreground">{SIGNATURE_IMAGE_HELP}</p>
     <input ref={upload} type="file" className="upload-input" tabIndex={-1} aria-label={`Upload your ${what}`} accept="image/png,image/jpeg" aria-invalid={!!said||undefined} aria-describedby={said?"signature-upload-help signature-problem":"signature-upload-help"} onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(file)void choose(file);}}/>
     <Button type="button" variant="outline" className="min-h-11" aria-describedby="signature-upload-help" onClick={()=>upload.current?.click()}>{image?"Choose another file":"Choose a file"}</Button>
     {loading?<p role="status" className="text-sm">Preparing preview…</p>:image?<div role="img" aria-label={`${what} preview`} className="signature-sample" data-paper=""><AnswerInk type={kind} value={image} box={{width:220,height:44}}/></div>:<p className="text-sm text-foreground">No picture selected.</p>}
     {message}
    </TabsContent>
   </Tabs>
   <DialogFooter className="max-[400px]:[&>button]:w-full">{filled&&<Button type="button" variant="ghost" className="sm:mr-auto sm:-ml-4 min-h-11" onClick={onEmpty}>Remove from this field</Button>}<Button type="button" variant="outline" className="min-h-11" onClick={onClose}>Cancel</Button><Button type="submit" disabled={mode==="upload"&&loading} className="min-h-11">{signature?"Use this signature":"Use these initials"}</Button></DialogFooter>
  </form>
 </DialogContent></Dialog>;
}
