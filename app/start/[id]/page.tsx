import type { Metadata } from "next";
import { PublicSigning } from "@/components/public-signing";
export const metadata:Metadata={title:"Start signing · Neander E-Signatures",robots:{index:false,follow:false},referrer:"no-referrer"};
export default async function Page({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{hint?:string|string[]}>}) {
  const {hint}=await searchParams;
  return <PublicSigning id={(await params).id} titleHint={typeof hint==='string'&&/^[A-Za-z0-9_-]{43}$/.test(hint)?hint:undefined}/>;
}
