import { NextResponse,type NextRequest } from "next/server";
import { signedInDestination } from "@/lib/login-return";
import { principal } from "@/server/http";

// Before the page renders, so signed-in people never see the form and everyone
// else gets it at once. The check is the workspace's own, so nothing loops.
export const config={matcher:"/login"};
export async function proxy(request:NextRequest){
 const destination=await signedInDestination(Object.fromEntries(request.nextUrl.searchParams),()=>principal(request));
 return destination?NextResponse.redirect(new URL(destination,request.nextUrl),{headers:{"Cache-Control":"no-store"}}):NextResponse.next();
}
