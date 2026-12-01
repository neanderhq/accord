import Link from "next/link";
import { AuthFrame } from "@/components/auth-frame";
import { Button } from "@/components/ui/button";
import { Card,CardContent,CardDescription,CardHeader } from "@/components/ui/card";

export default function Page(){
  return <AuthFrame><Card><CardHeader><h1 data-slot="card-title">Request a fresh reset email</h1><CardDescription>Use Forgot password on the sign-in page to recover your managed account.</CardDescription></CardHeader><CardContent>
    <Button asChild><Link href="/login">Go to sign in</Link></Button>
  </CardContent></Card></AuthFrame>;
}
