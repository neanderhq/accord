import { Completion } from "@/components/completion";
export default async function Page({params}:{params:Promise<{token:string}>}){return <Completion token={(await params).token}/>;}
