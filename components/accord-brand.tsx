import Image from "next/image";
import { cn } from "@/lib/utils";

export function AccordBrand({name="Neander E-Signatures",className,markOnly=false}:{name?:string;className?:string;markOnly?:boolean}) {
 return <span aria-hidden={markOnly||undefined} className={cn("brand accord-brand",className)}>
  <Image className="accord-brand-mark" src="/product-mark.svg" alt="" width={84} height={84} sizes="32px" loading="eager"/>
  {!markOnly&&<span className="accord-brand-name">{name}</span>}
 </span>;
}
