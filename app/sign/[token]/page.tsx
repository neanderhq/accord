import { Signing } from "@/components/signing";
export const metadata={title:"Sign document"};
export default async function Page({params}:{params:Promise<{token:string}>}){return <Signing token={(await params).token}/>;}
