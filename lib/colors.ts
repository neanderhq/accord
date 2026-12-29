import type { CSSProperties } from "react";
import { AVATAR_PALETTE } from "../components/initials-avatar";

/** Soft tints with a readable ink, for covers and for fields on a page. */
export const SOFT_PALETTE = [
 {background:"#e3edf9",foreground:"#34577f"},
 {background:"#e7e5f5",foreground:"#5b4a82"},
 {background:"#f4e3eb",foreground:"#83445f"},
 {background:"#f7e6db",foreground:"#884b2f"},
 {background:"#f4ecd3",foreground:"#79601e"},
 {background:"#e7eddc",foreground:"#506537"},
 {background:"#dfeee7",foreground:"#356650"},
 {background:"#dfeef0",foreground:"#35636c"},
] as const;

export function identityHash(value:string) {
 // Fixed integer hashing keeps a cover the same in every render environment.
 let hash=2166136261;
 for(const character of value.trim().toLowerCase())hash=Math.imul(hash^character.codePointAt(0)!,16777619);
 return hash>>>0;
}
export const coverColor=(id:string)=>SOFT_PALETTE[identityHash(`document:${id}`)%SOFT_PALETTE.length];

// People on one envelope: neighbours get clearly different colors. Each has the avatar's gradient
// (an index into AVATAR_PALETTE) and the soft tint of the same hue for their fields.
const people=[
 {avatar:0,background:"#e3edf9",foreground:"#34577f"},
 {avatar:5,background:"#f4ecd3",foreground:"#79601e"},
 {avatar:3,background:"#f8e2e9",foreground:"#8a3a58"},
 {avatar:1,background:"#e7e5f5",foreground:"#5b4a82"},
 {avatar:4,background:"#f9e3e0",foreground:"#8f3f38"},
 {avatar:2,background:"#f3e4f4",foreground:"#74427a"},
] as const;
export const personColor=(index:number)=>people[Math.max(0,index)%people.length];
export const personGradient=(index:number)=>{const [top,bottom,ink]=AVATAR_PALETTE[personColor(index).avatar];return {"--avatar-top":top,"--avatar-bottom":bottom,"--avatar-ink":ink} as CSSProperties;};
/** The tint and ink of a person's fields. */
export const personTint=(index:number)=>{const {background,foreground}=personColor(index);return {"--tint":background,"--ink":foreground} as CSSProperties;};
