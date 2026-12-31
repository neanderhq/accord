"use client";
import { useId,type ReactNode,type RefObject } from "react";
import { X } from "lucide-react";
import { Button } from "./ui/button";
import { Popover,PopoverAnchor,PopoverContent } from "./ui/popover";

/** A few choices that belong to one button open at that button, so the page they are about stays in view. On a phone they come up from the bottom.
 * Something chosen in a menu belongs to the button of that menu. */
export function ButtonPopover({open,onOpenChange,button,title,description,busy,onClosed,children}:{open:boolean;onOpenChange:(open:boolean)=>void;button:RefObject<HTMLElement|null>;title:string;description?:string;busy?:boolean;onClosed?:()=>void;children:ReactNode}) {
  const id=useId();
  return <Popover modal open={open} onOpenChange={next=>{if(!busy)onOpenChange(next);}}>
    <PopoverAnchor virtualRef={button as RefObject<HTMLElement>}/>
    <PopoverContent align="end" sideOffset={8} collisionPadding={16} data-button-popover="" aria-labelledby={`${id}-title`} aria-describedby={description?`${id}-text`:undefined}
      // The first choice, not the close button. On a phone no keyboard comes up before somebody asks for it.
      onOpenAutoFocus={event=>{event.preventDefault();const popover=event.currentTarget as HTMLElement,first=matchMedia("(pointer:fine)").matches?popover.querySelector<HTMLElement>("[data-popover-head]~* :is(input,textarea,button):not(:disabled)"):null;(first??popover).focus({preventScroll:true});}}
      onCloseAutoFocus={event=>{event.preventDefault();if(onClosed)onClosed();else button.current?.focus({preventScroll:true});}}>
      <div data-popover-head=""><h2 id={`${id}-title`}>{title}</h2><Button type="button" variant="ghost" size="icon" aria-label="Close" disabled={busy} onClick={()=>onOpenChange(false)}><X aria-hidden="true"/></Button>{description&&<p id={`${id}-text`}>{description}</p>}</div>
      {children}
    </PopoverContent>
  </Popover>;
}
