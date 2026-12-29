import type { ReactNode,Ref } from "react";
import Image from "next/image";

// One frame for every signed-out screen. The logo is no link: most people here have no account to sign in to. Layout and styles live in app/auth.css.
export function AuthFrame({title,titleRef,description,options,children}:{title:string;titleRef?:Ref<HTMLHeadingElement>;description?:string;options?:ReactNode;children?:ReactNode}) {
 return <main data-auth-page="">
  <div data-auth-column="">
   <div data-ui="auth-brand">
    <Image data-ui="brand-mark" src="/product-mark.svg" alt="" width={84} height={84} sizes="44px" loading="eager"/>
    <span data-ui="brand-name">Neander E-Signatures</span>
   </div>
   <section data-auth-card="" aria-labelledby="auth-title">
    <header data-auth-heading="">
     <h1 id="auth-title" ref={titleRef} tabIndex={-1}>{title}</h1>
     {description&&<p>{description}</p>}
    </header>
    {children}
    {options&&<div data-auth-options="">{options}</div>}
   </section>
   <p data-auth-footer="">Private documents. Clear evidence.</p>
  </div>
 </main>;
}
