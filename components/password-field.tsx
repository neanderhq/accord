"use client";

import { useState,type ComponentProps } from "react";
import { Eye,EyeOff } from "lucide-react";

// For every password on an account screen. Starts hidden and keeps the typed value when it switches.
export function PasswordField({children,...input}:Omit<ComponentProps<"input">,"id"|"type">){
  const [shown,setShown]=useState(false);
  const Icon=shown?EyeOff:Eye;
  return <div data-auth-field="">
    <label htmlFor="password">Password</label>
    <input {...input} id="password" type={shown?"text":"password"} autoCapitalize="none" spellCheck={false}/>
    <button type="button" data-auth-reveal="" aria-controls="password" aria-label={shown?"Hide password":"Show password"} onClick={()=>setShown(!shown)}><Icon aria-hidden/></button>
    {children}
  </div>;
}
