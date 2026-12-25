import Image from "next/image";
import { cn } from "@/lib/utils";

export function AccordBrand({size="default",name="Neander E-Signatures",className,markOnly=false}:{size?:"default"|"large";name?:string;className?:string;markOnly?:boolean}) {
 return <span aria-hidden={markOnly||undefined} className={cn("brand accord-brand",size==="large"&&"accord-brand-large",className)}>
  <Image className="accord-brand-mark" src="/product-mark.svg" alt="" width={84} height={84} sizes={size==="large"?"44px":"32px"} loading="eager"/>
  {!markOnly&&<span className="accord-brand-name">{name}</span>}
 </span>;
}

export function WorkspaceLoader() {
 return <div className="workspace-loading" role="status">
  <Image className="workspace-loading-mark" src="/product-mark.svg" alt="" aria-hidden="true" width={84} height={84} sizes="48px" loading="eager"/>
  <span className="sr-only">Loading your workspace</span>
 </div>;
}
