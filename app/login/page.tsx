"use client";

import { SignIn } from "@/components/sign-in";
import { returnPath } from "@/lib/login-return";

export default function Page(){return <SignIn onSignedIn={()=>location.assign(returnPath(new URL(location.href).searchParams.get("returnTo")))}/>;}
