import { ApiError } from "./client-api";
import { MAX_FILE_NAME } from "./file-name";
export const MAX_UPLOAD=8*1024*1024;
export type UploadResult={name:string;state:"waiting"|"uploading"|"added"|"refused"|"unconfirmed"|"not-tried";problem?:string};
// These answers are about one file, so the files after it can still be added. After any other
// error, such as a lost connection or a newer version of the envelope, the rest would fail too.
const aboutTheFile=/^(PDF|DOCX|FILE|DOCUMENT|BODY)_/;
/** Uploads files one after another and reports what became of each one. */
export async function uploadEach(files:File[],send:(file:File)=>Promise<void>,report:(results:UploadResult[])=>void){
  const results:UploadResult[]=files.map(file=>({name:file.name,state:"waiting"}));
  const set=(index:number,state:UploadResult["state"],problem?:string)=>{results[index]={name:files[index].name,state,...(problem?{problem}:{})};report([...results]);};
  report([...results]);
  for(const [index,file] of files.entries()){
    set(index,"uploading");
    try{
      if(file.size>MAX_UPLOAD)throw new ApiError(`\u201c${file.name.slice(0,MAX_FILE_NAME)}\u201d is larger than 8 MB. Make it smaller or split it.`,"FILE_TOO_LARGE",413);
      await send(file);set(index,"added");
    }catch(error){
      if(error instanceof ApiError&&aboutTheFile.test(error.code)){set(index,"refused",error.message);continue;}
      // The page shows this error at the top. Without an answer the file may have been added all the same.
      set(index,error instanceof ApiError&&error.code==="NO_ANSWER"?"unconfirmed":"refused");
      for(let rest=index+1;rest<files.length;rest++)set(rest,"not-tried");
      throw error;
    }
  }
  return results;
}
export function uploadNotice(results:UploadResult[]){
  const added=results.filter(result=>result.state==="added").length;
  if(!added)return "";
  return added===results.length?"Documents saved privately; DOCX files were converted to PDF; review each page before placing fields.":`${added} of ${results.length} files saved privately; review each page before placing fields.`;
}
