import Link from "next/link";
import { Files } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WorkspaceFrame } from "@/components/workspace-frame";

export const metadata={title:"Page not found"};
/** Every address without a page: the shell stays, with a way back. */
export default function NotFound(){
  return <WorkspaceFrame><section className="empty-state missing-page"><Files aria-hidden="true"/><h1>This page does not exist</h1><p>The link may be old or mistyped. Your envelopes are still where they were.</p><Button asChild><Link href="/">Go to the overview</Link></Button></section></WorkspaceFrame>;
}
