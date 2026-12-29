"use client";
import { useEffect,useEffectEvent,useLayoutEffect,useRef,useState,type CSSProperties,type KeyboardEvent,type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Calendar,CaseSensitive,Copy,CopyPlus,PenLine,Signature,SquareCheck,Trash2,UserRound } from "lucide-react";
import { personColor } from "@/lib/avatar";
import { missingFields,personLabel } from "@/lib/envelope-wizard";
import { displayedBox } from "@/lib/field-text";
import { bySender,MAX_LABEL,type Field,type Geometry } from "@/lib/model";
import { areaOnPage,newFieldSize,pageSize,placeOnPage } from "@/lib/page-place";
import { senderTextProblem } from "@/lib/signing";
import type { EnvelopeView } from "@/lib/ui-types";
import { counted } from "@/lib/utils";
import { AnswerInk } from "./answer-ink";
import { Choice } from "./app-kit";
import { DocumentPages,toLookAt } from "./document-pages";
import { PersonDot } from "./draft-details";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { useZoom,ZoomControl } from "./zoom";

type Kind=Field["type"];
/** Whose fields are placed, the tool in hand and the field that is open. */
export type Placing={person:string;tool:Kind|null;selected:string};
export const fieldKinds:Record<Kind,{label:string;icon:typeof Signature}>={signature:{label:"Signature",icon:Signature},initials:{label:"Initials",icon:PenLine},name:{label:"Name",icon:UserRound},date:{label:"Date",icon:Calendar},text:{label:"Text",icon:CaseSensitive},checkbox:{label:"Checkbox",icon:SquareCheck}};
/** What a field is called on the page. */
export const fieldName=(field:Field)=>bySender(field)?"Your text":field.label?.trim()||fieldKinds[field.type].label;
const MAX_FIELDS=200,SENDER="sender",layerId=(document:string,page:number)=>`${document}:${page}`;
const colours=(index:number)=>{const {background,foreground}=personColor(Math.max(0,index));return {"--tint":background,"--ink":foreground} as CSSProperties;};
const layerAt=(x:number,y:number)=>document.elementFromPoint(x,y)?.closest<HTMLElement>("[data-place]")??null;

export function DraftFields({draft,placing,onPlacing,onFields,say}:{draft:EnvelopeView;placing:Placing;onPlacing:(change:Partial<Placing>)=>void;onFields:(fields:Field[])=>void;say:(text:string)=>void}) {
  const root=useRef<HTMLDivElement>(null),desk=useRef<HTMLDivElement>(null),ghost=useRef<HTMLDivElement>(null),pointer=useRef({x:-1000,y:-1000}),dragged=useRef(false),drag=useRef<{cancel:()=>void}|null>(null),latest=useRef(draft.fields);
  const [full,setFull]=useState(false),held=useRef(false),zoom=useZoom(desk);
  useLayoutEffect(()=>{latest.current=draft.fields;});
  const {recipients,documents,fields}=draft,ordered=recipients.length>1&&draft.routing==="sequential";
  const active=Math.max(0,recipients.findIndex(person=>person.id===placing.person)),person=recipients[active],tool=placing.tool,selected=fields.find(field=>field.id===placing.selected);
  const problem=selected&&senderTextProblem(selected,documents.find(file=>file.id===selected.documentId)?.geometry[selected.page]?.rotation);
  const missing=missingFields(draft),nameOf=(id:string)=>{const index=recipients.findIndex(other=>other.id===id);return personLabel(recipients[index]??{name:"",email:""},Math.max(0,index));};
  const geometryOf=(layer:string):Geometry=>{const [id,page]=layer.split(":");return documents.find(file=>file.id===id)!.geometry[Number(page)];};
  const store=(next:Field[])=>{latest.current=next;setFull(false);onFields(next);};
  const change=(id:string,values:Partial<Field>)=>store(latest.current.map(field=>field.id===id?{...field,...values}:field));
  const focusField=(id:string)=>requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>(`[data-field="${id}"]`)?.focus({preventScroll:true}));

  function place(kind:Kind,layer:HTMLElement,x:number,y:number){
    if(latest.current.length>=MAX_FIELDS){setFull(true);onPlacing({tool:null});return;}
    const key=layer.dataset.place!,geometry=geometryOf(key),box=layer.getBoundingClientRect(),size=newFieldSize(kind,geometry),[documentId,page]=key.split(":");
    const field:Field={id:crypto.randomUUID(),documentId,recipientId:person.id,type:kind,page:Number(page),...areaOnPage({left:(x-box.left)/box.width-size.width/2,top:(y-box.top)/box.height-size.height/2,...size},geometry),required:true};
    store([...latest.current,field]);onPlacing({tool:null,selected:field.id});focusField(field.id);
    say(`${fieldKinds[kind].label} placed for ${nameOf(person.id)}`);
  }
  // From the keyboard there is no pointer to follow, so the field goes to the middle of what is on the screen.
  function placeInView(kind:Kind){
    const view=desk.current!.getBoundingClientRect(),middle=(view.top+view.bottom)/2;
    const near=Array.from(desk.current!.querySelectorAll<HTMLElement>("[data-place]")).map(layer=>({layer,box:layer.getBoundingClientRect()})).sort((a,b)=>Math.max(a.box.top-middle,middle-a.box.bottom,0)-Math.max(b.box.top-middle,middle-b.box.bottom,0))[0];
    if(near)place(kind,near.layer,near.box.left+near.box.width/2,Math.max(near.box.top,Math.min(middle,near.box.bottom)));
  }
  function moveGhost(x:number,y:number,shown:boolean){
    pointer.current={x,y};
    const element=ghost.current;if(!element)return;
    element.hidden=!shown;if(!shown||!element.dataset.kind)return;
    const layer=layerAt(x,y)??desk.current?.querySelector<HTMLElement>("[data-place]");if(!layer)return;
    const box=layer.getBoundingClientRect(),size=newFieldSize(element.dataset.kind as Kind,geometryOf(layer.dataset.place!));
    element.style.width=`${size.width*box.width}px`;element.style.height=`${size.height*box.height}px`;element.style.transform=`translate(${x}px,${y}px) translate(-50%,-50%)`;
  }
  const followPointer=useEffectEvent((event:PointerEvent)=>moveGhost(event.clientX,event.clientY,event.pointerType!=="touch"));
  useEffect(()=>{
    if(!tool)return;
    moveGhost(pointer.current.x,pointer.current.y,pointer.current.x>=0);
    const follow=(event:PointerEvent)=>followPointer(event);
    window.addEventListener("pointermove",follow);return()=>window.removeEventListener("pointermove",follow);
  },[tool]);

  /** Calls `move` until the pointer is released or Escape is pressed. */
  // Letting go of a field beside it counts as a click on the page, which must not close the field.
  function track(event:ReactPointerEvent,move:(event:PointerEvent)=>void,end:(event:PointerEvent|null)=>void){
    const id=event.pointerId;held.current=true;
    const follow=(next:PointerEvent)=>{
      if(next.pointerId!==id)return;
      const view=desk.current!.getBoundingClientRect();
      if(next.clientX>view.left&&next.clientX<view.right){if(next.clientY<view.top+36)desk.current!.scrollBy(0,-14);else if(next.clientY>view.bottom-36)desk.current!.scrollBy(0,14);}
      if(next.clientY>view.top&&next.clientY<view.bottom){if(next.clientX<view.left+24)desk.current!.scrollBy(-14,0);else if(next.clientX>view.right-24)desk.current!.scrollBy(14,0);}
      move(next);
    };
    const finish=(next:PointerEvent|null)=>{window.removeEventListener("pointermove",follow);window.removeEventListener("pointerup",up);window.removeEventListener("pointercancel",cancel);drag.current=null;end(next);};
    const up=(next:PointerEvent)=>{if(next.pointerId===id)finish(next);},cancel=(next:PointerEvent)=>{if(next.pointerId===id)finish(null);};
    window.addEventListener("pointermove",follow);window.addEventListener("pointerup",up);window.addEventListener("pointercancel",cancel);
    drag.current={cancel:()=>finish(null)};
  }
  useEffect(()=>()=>drag.current?.cancel(),[]);

  function takeTool(kind:Kind,event:ReactPointerEvent){
    dragged.current=false;pointer.current={x:event.clientX,y:event.clientY};
    // A finger scrolls the tools. It places a field by tapping the tool and then the page.
    if(event.button!==0||event.pointerType==="touch")return;
    const start={x:event.clientX,y:event.clientY};
    track(event,next=>{if(!dragged.current&&Math.hypot(next.clientX-start.x,next.clientY-start.y)>6){dragged.current=true;onPlacing({tool:kind,selected:""});}},end=>{
      if(!dragged.current)return;
      const layer=end&&layerAt(end.clientX,end.clientY);
      if(layer)place(kind,layer,end.clientX,end.clientY);else onPlacing({tool:null});
    });
  }
  function pickTool(kind:Kind,keyboard:boolean){
    if(dragged.current){dragged.current=false;return;}
    if(keyboard)placeInView(kind);else onPlacing({tool:tool===kind?null:kind,selected:""});
  }
  function grab(field:Field,event:ReactPointerEvent<HTMLElement>){
    if(event.button!==0||!event.isPrimary)return;
    const wasOpen=placing.selected===field.id;
    if(!wasOpen)onPlacing({selected:field.id,person:field.recipientId});
    // The first touch opens a field, so that a page full of fields can still be scrolled.
    if(event.pointerType==="touch"&&!wasOpen)return;
    const box=event.currentTarget.getBoundingClientRect(),dx=event.clientX-box.left,dy=event.clientY-box.top,start={x:event.clientX,y:event.clientY};
    const geometry=geometryOf(layerId(field.documentId,field.page)),shown=placeOnPage(field,geometry),paper=pageSize(geometry),width=shown.width*paper.width,height=shown.height*paper.height;
    let moved=false;
    track(event,next=>{
      if(!moved&&Math.hypot(next.clientX-start.x,next.clientY-start.y)<4)return;
      moved=true;const layer=layerAt(next.clientX,next.clientY);if(!layer)return;
      const key=layer.dataset.place!,[documentId,page]=key.split(":"),to=geometryOf(key),size=pageSize(to),view=layer.getBoundingClientRect();
      change(field.id,{documentId,page:Number(page),...areaOnPage({left:(next.clientX-dx-view.left)/view.width,top:(next.clientY-dy-view.top)/view.height,width:width/size.width,height:height/size.height},to)});
    },end=>{if(!end&&moved)change(field.id,field);focusField(field.id);});
  }
  function resize(field:Field,event:ReactPointerEvent<HTMLElement>){
    if(event.button!==0||!event.isPrimary)return;
    event.stopPropagation();
    const geometry=geometryOf(layerId(field.documentId,field.page)),shown=placeOnPage(field,geometry),view=event.currentTarget.closest<HTMLElement>("[data-place]")!.getBoundingClientRect(),start={x:event.clientX,y:event.clientY};
    track(event,next=>stretch(field,geometry,shown.width+(next.clientX-start.x)/view.width,shown.height+(next.clientY-start.y)/view.height),end=>{if(!end)change(field.id,field);focusField(field.id);});
  }
  function stretch(field:Field,geometry:Geometry,width:number,height:number){
    const shown=placeOnPage(field,geometry),paper=pageSize(geometry),fit=(value:number,least:number,start:number)=>Math.max(Math.min(least,1),Math.min(value,1-start));
    change(field.id,areaOnPage({left:shown.left,top:shown.top,width:fit(width,12/paper.width,shown.left),height:fit(height,12/paper.height,shown.top)},geometry));
  }
  function remove(field:Field){
    store(latest.current.filter(other=>other.id!==field.id));onPlacing({selected:""});say(`${fieldKinds[field.type].label} removed`);
    requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>(`[data-tool="${field.type}"]`)?.focus({preventScroll:true}));
  }
  function press(field:Field,event:KeyboardEvent){
    if(event.key==="Delete"||event.key==="Backspace"){event.preventDefault();remove(field);return;}
    const step=({ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]} as Record<string,[number,number]>)[event.key];
    if(!step||event.altKey||event.metaKey||event.ctrlKey)return;
    event.preventDefault();
    const now=latest.current.find(other=>other.id===field.id)??field,geometry=geometryOf(layerId(now.documentId,now.page)),shown=placeOnPage(now,geometry),paper=pageSize(geometry),dx=step[0]*3/paper.width,dy=step[1]*3/paper.height;
    if(event.shiftKey)stretch(now,geometry,shown.width+dx,shown.height+dy);
    else change(now.id,areaOnPage({...shown,left:shown.left+dx,top:shown.top+dy},geometry));
  }
  function copy(field:Field){
    if(latest.current.length>=MAX_FIELDS){setFull(true);return;}
    const geometry=geometryOf(layerId(field.documentId,field.page)),shown=placeOnPage(field,geometry),beside=(start:number,size:number)=>start+size+.03<=1?start+.03:start-.03;
    const next={...field,id:crypto.randomUUID(),...areaOnPage({...shown,left:beside(shown.left,shown.width),top:beside(shown.top,shown.height)},geometry)};
    store([...latest.current,next]);onPlacing({selected:next.id});focusField(next.id);say(`${fieldKinds[field.type].label} copied`);
  }
  function everyPage(field:Field){
    const from=geometryOf(layerId(field.documentId,field.page)),shown=placeOnPage(field,from),paper=pageSize(from);
    const pages=documents.flatMap(file=>file.geometry.map((geometry,page)=>({documentId:file.id,page,geometry})));
    const added=pages.flatMap(({documentId,page,geometry})=>{
      const size=pageSize(geometry),area=areaOnPage({left:shown.left,top:shown.top,width:shown.width*paper.width/size.width,height:shown.height*paper.height/size.height},geometry);
      const there=latest.current.some(other=>other.documentId===documentId&&other.page===page&&other.type===field.type&&other.recipientId===field.recipientId&&Math.abs(other.x-area.x)<1&&Math.abs(other.y-area.y)<1);
      return there?[]:[{...field,id:crypto.randomUUID(),documentId,page,...area}];
    });
    if(latest.current.length+added.length>MAX_FIELDS){setFull(true);return;}
    store([...latest.current,...added]);say(added.length?`${fieldKinds[field.type].label} added on ${counted(added.length,"more page")}`:"This field is already on every page");
  }
  // Escape puts away the tool, a field in motion or the open field, before it closes the drawer. Menus and dialogs come first.
  const escape=useEffectEvent((event:globalThis.KeyboardEvent)=>{
    const at=event.target as Element;
    if(event.key!=="Escape"||!(at===document.body||root.current?.closest("[data-draft]")?.contains(at)||at.contains(root.current)))return;
    if(drag.current)drag.current.cancel();else if(tool)onPlacing({tool:null});else if(placing.selected)onPlacing({selected:""});else return;
    event.preventDefault();event.stopImmediatePropagation();
  });
  useEffect(()=>{const listen=(event:globalThis.KeyboardEvent)=>escape(event);window.addEventListener("keydown",listen,true);return()=>window.removeEventListener("keydown",listen,true);},[]);

  const hint=full?`An envelope can have up to ${MAX_FIELDS} fields.`:tool?`Click on the page to place ${fieldKinds[tool].label.toLowerCase()} for ${nameOf(person.id)}. Esc to stop.`:fields.length?"":"Pick a field, then click where it goes";
  const Ghost=tool&&fieldKinds[tool].icon;
  return <div ref={root} className="place" onPointerDownCapture={()=>{held.current=false;}} data-armed={tool||undefined} data-open={selected?"":undefined}>
    <aside className="place-side" aria-label="People and fields">
      <section className="place-people"><h2>{recipients.length>1?"Fields for":"Fields for this person"}</h2><div>{recipients.map((other,index)=>{
        const count=fields.filter(field=>field.recipientId===other.id&&!bySender(field)).length,ready=!missing.people.includes(other);
        return <button key={other.id} type="button" aria-pressed={index===active} style={colours(index)} onClick={()=>onPlacing({person:other.id,selected:""})}><PersonDot person={other} index={index} ordered={ordered}/><span><b>{personLabel(other,index)}</b><small data-ready={ready||undefined}>{ready?counted(count,"field"):"Needs a signature"}</small></span></button>;
      })}</div></section>
      <section className="place-tools"><h2>Pick a field</h2><div style={colours(active)}>{(Object.keys(fieldKinds) as Kind[]).map(kind=>{const {label,icon:Icon}=fieldKinds[kind];return <button key={kind} type="button" data-tool={kind} aria-pressed={tool===kind} onPointerDown={event=>takeTool(kind,event)} onClick={event=>pickTool(kind,event.detail===0)}><Icon aria-hidden="true"/>{label}</button>;})}</div></section>
      {selected&&<section className="place-field" aria-label={`${fieldKinds[selected.type].label} field`}>
        <div><h2>{fieldKinds[selected.type].label} field</h2><Button type="button" variant="link" onClick={()=>onPlacing({selected:""})}>Done</Button></div>
        <div className="draft-field"><Label>{selected.type==="text"?"Filled in by":"For"}</Label><Choice label={selected.type==="text"?"Filled in by":"For"} value={bySender(selected)?SENDER:selected.recipientId} onChange={recipientId=>{if(recipientId===SENDER)return change(selected.id,{value:""});change(selected.id,{recipientId,value:undefined});onPlacing({person:recipientId});}} options={[...recipients.map((other,index)=>({value:other.id,label:personLabel(other,index)})),...(selected.type==="text"?[{value:SENDER,label:"Me, before sending"}]:[])]}/></div>
        {bySender(selected)?<div className="draft-field"><Label htmlFor="field-value">Text</Label><Input id="field-value" autoComplete="off" maxLength={500} placeholder="For example, $5,000" value={selected.value} aria-invalid={!!problem&&!!selected.value||undefined} aria-describedby="field-value-help" onChange={event=>change(selected.id,{value:event.target.value})}/>{problem&&selected.value?<p id="field-value-help" className="draft-problem" role="alert">{problem}</p>:<p id="field-value-help" className="draft-help">Everyone who signs sees it. Nobody can change it.</p>}</div>
          :["text","checkbox"].includes(selected.type)&&<div className="draft-field"><Label htmlFor="field-label">What to {selected.type==="text"?"write":"tick"} <span>(optional)</span></Label><Input id="field-label" autoComplete="off" maxLength={MAX_LABEL} placeholder={selected.type==="text"?"For example, Job title":"For example, I read the terms"} value={selected.label??""} onChange={event=>change(selected.id,{label:event.target.value})}/></div>}
        {!bySender(selected)&&<div className="place-required"><Checkbox id="field-required" checked={selected.required} disabled={selected.type==="signature"&&selected.required} onCheckedChange={checked=>change(selected.id,{required:checked===true})}/><Label htmlFor="field-required">Must be filled in</Label></div>}
        <div className="place-actions"><Button type="button" variant="outline" onClick={()=>copy(selected)}><Copy/>Copy</Button><Button type="button" variant="outline" title="Put this field on every page" onClick={()=>everyPage(selected)}><CopyPlus/>Every page</Button><Button type="button" variant="outline" onClick={()=>remove(selected)}><Trash2/>Remove</Button></div>
      </section>}
    </aside>
    <div ref={desk} className="place-desk" style={{"--zoom":zoom.zoom/100} as CSSProperties}>
      {documents.length>1&&<nav className="place-jump" aria-label="Documents">{documents.map(file=><button key={file.id} type="button" title={file.name} onClick={()=>document.getElementById(`draft-document-${file.id}`)?.scrollIntoView({block:"start",behavior:matchMedia("(prefers-reduced-motion:reduce)").matches?"auto":"smooth"})}>{file.name}</button>)}</nav>}
      {documents.map(file=><DocumentPages key={file.id} id={`draft-document-${file.id}`} name={file.name} url={toLookAt(`/api/envelopes/${draft.id}/documents?file=${file.id}`)} geometry={file.geometry}>{page=><div className="place-layer" data-place={layerId(file.id,page)} onClick={event=>{if(tool)place(tool,event.currentTarget,event.clientX,event.clientY);else if(event.target===event.currentTarget&&!held.current)onPlacing({selected:""});}}>
        {fields.filter(field=>field.documentId===file.id&&field.page===page).map(field=>{
          const index=recipients.findIndex(other=>other.id===field.recipientId),{icon:Icon}=fieldKinds[field.type],label=fieldName(field),mine=bySender(field),{left,top,width,height}=placeOnPage(field,file.geometry[page]),open=field.id===placing.selected;
          return <div key={field.id} className="place-box" data-open={open||undefined} data-mine={mine||undefined} style={{...(mine?{}:colours(index)),left:`${left*100}%`,top:`${top*100}%`,width:`${width*100}%`,height:`${height*100}%`}}>
            <button type="button" data-field={field.id} aria-pressed={open} aria-label={`${mine?`Your text: ${field.value||"empty"}`:`${label} for ${nameOf(field.recipientId)}`}. Arrow keys move it, with Shift they change its size, Delete removes it.`} onPointerDown={event=>grab(field,event)} onClick={event=>{if(event.detail===0)onPlacing({selected:field.id,person:field.recipientId});}} onKeyDown={event=>press(field,event)}>{field.value?<AnswerInk type="text" value={field.value} box={displayedBox(field,file.geometry[page].rotation)}/>:<><Icon aria-hidden="true"/>{field.type!=="checkbox"&&<span>{label}</span>}</>}</button>
            {open&&<span className="place-resize" aria-hidden="true" onPointerDown={event=>resize(field,event)}/>}
          </div>;
        })}
      </div>}</DocumentPages>)}
      {hint&&<p className="place-hint" role="status">{hint}</p>}
    </div>
    <ZoomControl {...zoom}/>
    {tool&&Ghost&&createPortal(<div ref={ghost} hidden className="place-box place-ghost" data-paper="" data-kind={tool} style={colours(active)} aria-hidden="true"><Ghost/>{tool!=="checkbox"&&<span>{fieldKinds[tool].label}</span>}</div>,document.body)}
  </div>;
}
