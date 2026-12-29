export class RequestTimeout extends Error { readonly code="REQUEST_TIMEOUT"; }
export async function withLoginTimeout<T>(request:(signal:AbortSignal)=>Promise<T>,milliseconds=8000):Promise<T>{
 const controller=new AbortController();
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([request(controller.signal),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{reject(new RequestTimeout());controller.abort();},milliseconds);})]);}
 finally{if(timer!==undefined)clearTimeout(timer);}
}
