"use client";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
export type CopiedLink={text:string;copied:boolean;to:string};
/** Says that a private link was copied. When the browser refused, it shows the link to copy by hand. */
export function CopiedLinkNotice({link,id}:{link:CopiedLink|null;id:string}){
 return <div className="copied-link" role="status">{link&&(link.copied?<p>Link copied. Send it only to {link.to}.</p>:<><Label htmlFor={id}>Your browser didn’t allow copying. Copy this link and send it only to {link.to}.</Label><Input id={id} readOnly value={link.text} onFocus={event=>event.currentTarget.select()}/></>)}</div>;
}
