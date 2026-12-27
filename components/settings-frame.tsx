"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { settingsSections,settingsHref } from "@/app/settings/sections";
import { useWorkspace,useWorkspaceNavigation } from "./workspace-context";
import { SettingsPage,sectionOrder } from "./settings";
import { ContentLoader } from "./content-loader";
import { PanelEnter,useSlow } from "./motion";

export function SettingsFrame({children}:{children:ReactNode}){
 const {workspace}=useWorkspace(),path=usePathname(),{pendingHref}=useWorkspaceNavigation(),pending=!!pendingHref?.startsWith("/settings")&&pendingHref!==path,waiting=useSlow(pending);
 const sectionOf=(href:string|null)=>settingsSections.find(item=>href===settingsHref(item.id))?.id??"contacts";
 const current=sectionOf(path),target=pending?sectionOf(pendingHref):current;
 return <SettingsPage section={waiting?target:current} target={target} workspace={workspace}><div aria-busy={pending}><div hidden={waiting}><PanelEnter order={sectionOrder(current)}>{children}</PanelEnter></div>{waiting&&<div className="route-waiting"><ContentLoader page/></div>}</div></SettingsPage>;
}
