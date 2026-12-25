"use client";

import { SignIn } from "@/components/sign-in";

export default function Page(){return <SignIn onSignedIn={()=>location.assign("/")}/>;}
