type Params=Record<string,string|string[]|undefined>;

// Only a page of this app, and never the sign-in page itself.
export function returnPath(value:unknown):string{
 if(typeof value!=="string"||!value.startsWith("/")||/[\\\u0000-\u0020]/.test(value))return "/";
 const base="http://accord.invalid",url=URL.parse(value,base);
 if(url?.origin!==base||url.pathname.startsWith("//")||/^\/(?:login|api)(?:\/|$)/i.test(url.pathname))return "/";
 return url.pathname+url.search+url.hash;
}

// Where /login sends someone, or null to show the form. Setup and verification
// links carry their own parameters, so they always reach the form.
export async function signedInDestination({returnTo,...link}:Params,signedIn:()=>Promise<unknown>):Promise<string|null>{
 if(Object.keys(link).length)return null;
 try{return await signedIn()?returnPath(returnTo):null;}catch{return null;}
}
