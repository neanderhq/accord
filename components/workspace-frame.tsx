"use client";
import type { ReactNode } from "react";
import { StartLoader } from "./content-loader";
import { WorkspaceProvider,useWorkspace } from "./workspace-context";
import { Shell } from "./app-kit";
import { SessionEnded } from "./session-ended";

function WorkspaceContent({children}:{children:ReactNode}){
 const w=useWorkspace();
 // Loading ends with the first answer and never returns, so the shell only shows known facts.
 if(w.loading&&!w.error)return <StartLoader label="Loading your workspace"/>;
 return <><Shell {...w} refresh={w.retry}>{children}</Shell>{w.signedOut&&<SessionEnded/>}</>;
}
export function WorkspaceFrame({children}:{children:ReactNode}){
 return <WorkspaceProvider><WorkspaceContent>{children}</WorkspaceContent></WorkspaceProvider>;
}
