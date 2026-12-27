export class ApiError extends Error {constructor(message:string,public code:string,public status:number){super(message);}}

export const workspaceAccessEvent="accord:workspace-access";
export function reportWorkspaceAccess(path:string,error:ApiError){
 if(typeof window!=="undefined"&&[401,403].includes(error.status)&&/^\/api\/(workspace|envelopes|team|manage)(\/|\?|$)/.test(path))window.dispatchEvent(new CustomEvent(workspaceAccessEvent,{detail:error}));
}
const answerLimit=60_000,uploadLimit=300_000;
// Every request goes through here, so a lost connection or a server that never answers reads the same everywhere.
export async function request<T>(path:string,init:RequestInit,read:(response:Response)=>Promise<T>):Promise<T>{
 const loading=!init.method||init.method==="GET",offline=typeof navigator!=="undefined"&&navigator.onLine===false,limit=new AbortController();let late=false;
 const timer=setTimeout(()=>{late=true;limit.abort();},init.body instanceof File?uploadLimit:answerLimit);
 try{return await read(await fetch(path,{...init,signal:init.signal?AbortSignal.any([init.signal,limit.signal]):limit.signal}));}
 catch(error){
  if(init.signal?.aborted||error instanceof ApiError)throw error;
  // A save that left the browser may have reached the server, so only one that never left is called unsaved.
  if(late)throw new ApiError(loading?"This is taking too long to load. Check your connection and try again.":"The server took too long to answer. Your change may have been saved, so check before trying again.","NO_ANSWER",0);
  if(error instanceof TypeError&&(loading||offline))throw new ApiError(`${loading?"Couldn’t load this.":"Couldn’t save."} Check your connection and try again.`,"NO_CONNECTION",0);
  if(error instanceof TypeError)throw new ApiError("The connection was lost. Your change may have been saved, so check before trying again.","NO_ANSWER",0);
  throw error;
 }finally{clearTimeout(timer);}
}
export async function api<T>(path:string,init:RequestInit={}):Promise<T> {
 return request(path,{...init,headers:{...(init.body&&!(init.body instanceof File)?{"Content-Type":"application/json"}:{}),...init.headers}},async r=>{
  const unreadable=Symbol(),value=await r.json().catch(error=>{if(error instanceof SyntaxError)return unreadable;throw error;});
  if(!r.ok){const error=new ApiError(value?.error??value?.message??`Request failed (HTTP ${r.status}). Reload and try again.`,value?.code??"REQUEST_FAILED",r.status);reportWorkspaceAccess(path,error);throw error;}
  if(value===unreadable)throw new ApiError("The server returned an unreadable response. Reload and try again.","BAD_RESPONSE",r.status);
  return value;
 });
}
// The save worked and only reading it back failed, so never let it look like a failed save.
export function savedNotRefreshed(error:unknown){
 const {code,status,message}=error as ApiError;
 return new ApiError(`Your change was saved, but the latest details couldn’t load. ${["NO_CONNECTION","NO_ANSWER"].includes(code)?"Check your connection, then reload the page.":message}`,"SAVED_NOT_REFRESHED",status??0);
}
