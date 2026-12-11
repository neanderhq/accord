import { avatarInitials } from "@/lib/avatar";

export function InitialsAvatar({id,name,fallback="?",size="default"}:{id?:string|null;name?:string|null;fallback?:string;size?:"default"|"small"|"tiny"}) {
 void id;
 return <span className={size==="default"?"avatar":`avatar avatar-${size}`} aria-hidden="true">{avatarInitials(name,fallback)}</span>;
}
