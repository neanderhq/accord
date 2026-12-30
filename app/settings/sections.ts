export const settingsSections=[
 {id:"contacts",title:"Contacts",description:"Manage saved recipients and import your contacts.",adminOnly:false},
 {id:"branding",title:"Branding",description:"Set your logo, color and how long envelopes stay in the list.",adminOnly:true},
 {id:"email-jobs",title:"Email & jobs",description:"See whether email is on, and what to do while it is off.",adminOnly:true},
 {id:"delivery-log",title:"Delivery log",description:"See what was sent to whom, and what didn’t arrive.",adminOnly:true},
 {id:"webhook",title:"Webhook endpoint",description:"Send workspace events to your HTTPS endpoint.",adminOnly:true},
 {id:"templates",title:"Reusable templates",description:"Reuse document templates, share them and manage template sending.",adminOnly:false},
] as const;
export type SettingsSectionId=typeof settingsSections[number]["id"];
export function settingsHref(section:SettingsSectionId){return `/settings/${section}`;}
export function canAccessSettingsSection(section:SettingsSectionId,role:string){
 return ["admin","sender","read-only"].includes(role)&&(!settingsSections.find(item=>item.id===section)!.adminOnly||role==="admin");
}
export type BrandingSettings={brandName:string;brandColor:string;retentionDays:number};
// Each page sends only its own settings. The others stay as they are. The logo is saved on its own, at once.
export function brandingSettingsPayload({brandName,brandColor,retentionDays}:BrandingSettings){return {brandName,brandColor,retentionDays};}
export function webhookSettingsPayload(webhook:{url:string;secret:string}){return {webhookUrl:webhook.url||null,...(webhook.secret?{webhookSecret:webhook.secret}:{})};}
