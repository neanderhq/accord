export class ApiError extends Error {constructor(message:string,public code:string,public status:number){super(message);}}

export const workspaceAccessEvent="accord:workspace-access";
const signedOutChannel="accord:signed-out",tab=Math.random();
// Signing out on purpose reaches every other tab of this browser.
export function announceSignOut(){if(typeof BroadcastChannel==="undefined")return;const channel=new BroadcastChannel(signedOutChannel);channel.postMessage(tab);channel.close();}
export function onSignOutElsewhere(clear:()=>void):()=>void{
 if(typeof BroadcastChannel==="undefined")return()=>{};
 const channel=new BroadcastChannel(signedOutChannel);channel.onmessage=event=>{if(event.data!==tab)clear();};return()=>channel.close();
}
const workspacePath=/^\/api\/(workspace|envelopes|team|manage|profile)(\/|\?|$)/;
export function reportWorkspaceAccess(path:string,error:ApiError){
 if(typeof window!=="undefined"&&[401,403].includes(error.status)&&workspacePath.test(path))window.dispatchEvent(new CustomEvent(workspaceAccessEvent,{detail:error}));
}
const answerLimit=60_000,uploadLimit=300_000;
export const lostConnection="The connection was lost. Your change may have been saved, so check before trying again.";
// Every request goes through here, so a lost connection or a server that never answers reads the same everywhere.
export async function request<T>(path:string,init:RequestInit,read:(response:Response,arriving:()=>void)=>Promise<T>):Promise<T>{
 const loading=!init.method||init.method==="GET",offline=typeof navigator!=="undefined"&&navigator.onLine===false,limit=new AbortController(),stop=()=>limit.abort();let late=false,timer:ReturnType<typeof setTimeout>|undefined;
 // Reading a file starts the wait again with every part that arrives.
 const wait=()=>{clearTimeout(timer);timer=setTimeout(()=>{late=true;stop();},init.body instanceof File?uploadLimit:answerLimit);};
 // AbortSignal.any would be shorter, but Safari before 17.4 does not have it.
 if(init.signal?.aborted)stop();else init.signal?.addEventListener("abort",stop);
 wait();
 try{return await read(await fetch(path,{...init,signal:limit.signal}),wait);}
 catch(error){
  if(init.signal?.aborted||error instanceof ApiError)throw error;
  // A save that left the browser may have reached the server, so only one that never left is called unsaved.
  if(late)throw new ApiError(loading?"This is taking too long to load. Check your connection and try again.":"The server took too long to answer. Your change may have been saved, so check before trying again.","NO_ANSWER",0);
  if(error instanceof TypeError&&(loading||offline))throw new ApiError(`${loading?"Couldn’t load this.":"Couldn’t save."} Check your connection and try again.`,"NO_CONNECTION",0);
  if(error instanceof TypeError)throw new ApiError(lostConnection,"NO_ANSWER",0);
  throw error;
 }finally{clearTimeout(timer);init.signal?.removeEventListener("abort",stop);}
}
// Documents can take minutes on a slow connection, so only silence ends the wait.
export async function readFile(response:Response,arriving:()=>void):Promise<ArrayBuffer>{
 if(!response.body)return response.arrayBuffer();
 const reader=response.body.getReader(),parts:Uint8Array<ArrayBuffer>[]=[];
 for(;;){const {done,value}=await reader.read();if(done)return new Blob(parts).arrayBuffer();arriving();parts.push(value);}
}
export async function api<T>(path:string,init:RequestInit={}):Promise<T> {
 return request(path,{...init,headers:{...(init.body&&!(init.body instanceof File)?{"Content-Type":"application/json"}:{}),...init.headers}},async r=>{
  const unreadable=Symbol(),value=await r.json().catch(error=>{if(error instanceof SyntaxError)return unreadable;throw error;});
  // The server always explains its own errors. Without that, nobody knows whether the change was saved.
  if(r.status>=500&&value===unreadable&&init.method&&init.method!=="GET")throw new ApiError(lostConnection,"NO_ANSWER",0);
  // Still on screen after the person signs in again, so it says what to do then.
  if(r.status===401&&workspacePath.test(path)){const error=new ApiError(!init.method||init.method==="GET"?"You were signed out before this could load. Reload the page.":"You were signed out, so this wasn’t saved. Save it again.",value?.code??"SIGN_IN_REQUIRED",401);reportWorkspaceAccess(path,error);throw error;}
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
