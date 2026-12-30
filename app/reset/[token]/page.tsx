import Link from "next/link";
import { AuthFrame } from "@/components/auth-frame";

export const metadata={title:"Request a fresh reset email"};
export default function Page(){
  return <AuthFrame title="Request a fresh reset email" description="Use Forgot password on the sign-in page to recover your managed account.">
    <Link data-action="primary" href="/login">Go to sign in</Link>
  </AuthFrame>;
}
