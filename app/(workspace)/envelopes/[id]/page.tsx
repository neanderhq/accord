import { Composer } from "@/components/composer";
export const metadata={title:"Envelope details"};
export default async function Page({params}:{params:Promise<{id:string}>}){return <Composer id={(await params).id}/>;}
