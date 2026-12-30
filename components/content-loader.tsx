import Image from "next/image";
import { AppLoader,PageLoader } from "./motion";
import { Skeleton } from "./ui/skeleton";

const mark=<Image src="/product-mark.svg" alt="" width={84} height={84} sizes="48px" loading="eager"/>;

// Nothing of the app or of a public page is there yet.
export function StartLoader({label="Loading"}:{label?:string}){return <AppLoader mark={mark} label={label}/>;}
// A page, a list or a whole record loads. It waits a moment, so quick answers never flash.
export function ContentLoader({label="Loading page content",size}:{label?:string;size?:"small"}){return <PageLoader mark={mark} label={label} size={size}/>;}
// A part of a page that is already there.
export function PartLoader({label}:{label:string}){
 return <div data-part-loader="" role="status"><span className="sr-only">{label}</span><div aria-hidden="true" className="part-loading"><Skeleton className="h-5 w-48"/><Skeleton className="h-4 w-3/4"/></div></div>;
}
