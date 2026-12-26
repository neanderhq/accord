"use client";
import type { ReactNode } from "react";
import { WorkspaceLoader } from "./accord-brand";
import { WorkspaceProvider,useWorkspace } from "./workspace-context";
import { Shell } from "./app-kit";

function WorkspaceContent({children}:{children:ReactNode}){
 const w=useWorkspace();
 // Loading ends with the first answer and never returns, so the shell only shows known facts.
 if(w.loading&&!w.error)return <WorkspaceLoader/>;
 return <Shell {...w} refresh={w.retry}>{children}</Shell>;
}
export function WorkspaceFrame({children}:{children:ReactNode}){
 return <WorkspaceProvider><WorkspaceContent>{children}</WorkspaceContent></WorkspaceProvider>;
}
