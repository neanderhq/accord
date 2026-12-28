import { CircleAlert,CircleCheck,CircleDashed,LoaderCircle } from "lucide-react";
import type { UploadResult } from "@/lib/uploads";
const looks={waiting:{icon:CircleDashed,label:"Waiting"},uploading:{icon:LoaderCircle,label:"Uploading\u2026"},added:{icon:CircleCheck,label:"Added"},refused:{icon:CircleAlert,label:"Not added"},unconfirmed:{icon:CircleAlert,label:"Not confirmed"},"not-tried":{icon:CircleDashed,label:"Not tried"}};
/** One line per chosen file: what became of it, and why when it was not added. */
export function UploadResults({results}:{results:UploadResult[]}){
  return <div id="upload-files" className="upload-feedback" role="status">{results.length?<ul className="upload-results">{results.map((result,index)=>{
    const {icon:Icon,label}=looks[result.state];
    return <li key={index} data-state={result.state}><Icon aria-hidden="true"/><div><span className="upload-name">{result.name}</span> <strong>{label}</strong>{result.problem&&<p>{result.problem}</p>}</div></li>;
  })}</ul>:"Choose one or more PDF or DOCX files."}</div>;
}
