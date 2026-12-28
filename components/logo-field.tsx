"use client";
import { useRef,useState } from "react";
import { ImageUp } from "lucide-react";
import { Button } from "./ui/button";

const MAX_BYTES=128*1024;
/** Makes a picture small enough to keep: a PNG of at most 512 points on its longer side. */
async function readLogo(file:File):Promise<string> {
  if(file.size>10*1024*1024)throw new Error("Choose a picture of up to 10 MB.");
  const url=URL.createObjectURL(file);
  try{
    const image=new Image();image.src=url;
    await image.decode().catch(()=>{throw new Error("This picture couldn’t be opened. Use a PNG, JPEG or WebP file.");});
    for(const most of [512,384,256,160]){
      const scale=Math.min(1,most/Math.max(image.naturalWidth,image.naturalHeight)),canvas=document.createElement("canvas");
      canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      canvas.getContext("2d")!.drawImage(image,0,0,canvas.width,canvas.height);
      const data=canvas.toDataURL("image/png");
      if((data.length-data.indexOf(",")-1)*3/4<=MAX_BYTES)return data;
    }
    throw new Error("This picture has too much detail for a logo. Choose a simpler one.");
  }finally{URL.revokeObjectURL(url);}
}
export function LogoField({value,disabled,onChange}:{value:string|null;disabled:boolean;onChange:(logo:string|null)=>void}) {
  const input=useRef<HTMLInputElement>(null),button=useRef<HTMLButtonElement>(null),[problem,setProblem]=useState("");
  async function choose(file:File) {
    setProblem("");
    try{onChange(await readLogo(file));}catch(error){setProblem((error as Error).message);}
  }
  return <div className="settings-field" role="group" aria-labelledby="logo-name"><p id="logo-name" className="text-sm font-medium">Logo</p>
    <input ref={input} type="file" className="upload-input" tabIndex={-1} aria-hidden="true" accept="image/png,image/jpeg,image/webp" disabled={disabled} onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(file)void choose(file);}}/>
    <div className="logo-field">{value&&<span className="logo-preview" data-paper=""><img src={value} alt="Your logo"/></span>}
      <Button ref={button} type="button" variant="outline" disabled={disabled} aria-describedby="logo-help" onClick={()=>input.current?.click()}><ImageUp/>{value?"Change logo":"Choose a logo"}</Button>
      {value&&<Button type="button" variant="ghost" disabled={disabled} onClick={()=>{setProblem("");onChange(null);button.current?.focus();}}>Remove logo</Button>}</div>
    {problem&&<p className="draft-problem" role="alert">{problem}</p>}
    <p id="logo-help" className="draft-help">PNG, JPEG or WebP. People see it at the top of the page where they sign.</p>
  </div>;
}
