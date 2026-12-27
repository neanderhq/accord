"use client";
import { useEffect,useRef,useState } from "react";
import { formatCalendarDay,parseCalendarDay } from "@/lib/dates";
import { Input } from "./ui/input";

// The browser's own date field follows the browser's language, so this one shows
// and reads the app's format. The calendar beside it is the picker.
export function DateField({id,value,onChange}:{id:string;value:string;onChange:(value:string)=>void}){
 const written=value?formatCalendarDay(value):"",[text,setText]=useState(written),[shownFor,setShownFor]=useState(value),input=useRef<HTMLInputElement>(null);
 if(value!==shownFor){setShownFor(value);if(parseCalendarDay(text)!==value)setText(written);}
 useEffect(()=>{input.current?.setCustomValidity(text.trim()&&!parseCalendarDay(text)?"Enter a date like Nov 27, 2026.":"");},[text]);
 return <Input ref={input} id={id} autoComplete="off" placeholder="e.g. Nov 27, 2026" value={text} onChange={event=>{setText(event.target.value);onChange(parseCalendarDay(event.target.value));}} onBlur={()=>{if(value)setText(written);}}/>;
}
