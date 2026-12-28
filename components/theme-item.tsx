"use client";
import { useSyncExternalStore } from "react";
import { Moon,Sun } from "lucide-react";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { themeKey } from "@/lib/theme";

const isDark=()=>document.documentElement.classList.contains("dark");
// The class on <html> is the truth. lib/theme.ts sets it before the first paint and from other tabs.
const onTheme=(listener:()=>void)=>{
 const watch=new MutationObserver(listener);
 watch.observe(document.documentElement,{attributeFilter:["class"]});
 return ()=>watch.disconnect();
};

/** Light or dark, remembered on this device. The user menu is the only place for it. */
export function ThemeItem(){
 const dark=useSyncExternalStore(onTheme,isDark,()=>false);
 const change=(event:Event)=>{
  event.preventDefault(); // The menu stays open, so the result is seen and can be undone.
  const next=!isDark(),apply=()=>{document.documentElement.classList.toggle("dark",next);};
  try{localStorage.setItem(themeKey,next?"dark":"light");}catch{/* Keep it for this visit. */}
  // The whole page fades together where the browser can do it.
  if(typeof document.startViewTransition!=="function"||matchMedia("(prefers-reduced-motion: reduce)").matches)apply();
  else document.startViewTransition(apply);
 };
 return <DropdownMenuItem data-ui="theme-switch" onSelect={change}>{dark?<Sun aria-hidden="true"/>:<Moon aria-hidden="true"/>}<span>{dark?"Light theme":"Dark theme"}</span></DropdownMenuItem>;
}
