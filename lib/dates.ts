// The one way every screen writes dates: Nov 27, 2026 at 4:48 PM. Activity is evidence, so it keeps 24-hour UTC times with seconds.
const day={day:"numeric",month:"short",year:"numeric"} as const,minute={hour:"2-digit",minute:"2-digit"} as const;
const write=(options:Intl.DateTimeFormatOptions)=>{const format=new Intl.DateTimeFormat("en-US",{...options,...(options.hour?{hourCycle:"h23"}:{})});return (value:string)=>format.format(new Date(value));};
export const formatDay=write(day);
const readable=(timeZone?:string)=>{
 const date=write({...day,timeZone}),time=new Intl.DateTimeFormat("en-US",{hour:"numeric",minute:"2-digit",timeZone});
 // Some browsers put a narrow no-break space before AM and PM.
 return (value:string)=>`${date(value)} at ${time.format(new Date(value)).replace(/\s/g," ")}`;
};
export const formatMinute=readable();
const utcMinute=readable("UTC");
export const formatMinuteUtc=(value:string)=>`${utcMinute(value)} UTC`;
export const formatSecondUtc=write({...day,...minute,second:"2-digit",timeZone:"UTC"});

// Calendar days are YYYY-MM-DD strings without a time zone.
export const formatCalendarDay=write({...day,timeZone:"UTC"});
export const formatCalendarMonth=write({month:"long",year:"numeric",timeZone:"UTC"});
export const formatSpokenDay=write({day:"numeric",month:"long",year:"numeric",timeZone:"UTC"});

const months=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
// Reads "Nov 27, 2026", "27 Nov 2026" or "2026-11-27". Anything else, Feb 31 included, is "".
export function parseCalendarDay(text:string):string{
 const value=text.trim().replace(/^([a-z]{3,9}\.?)\s+(\d{1,2}),?\s+(\d{4})$/i,"$2 $1 $3"),named=/^(\d{1,2})\s+([a-z]{3,9})\.?,?\s+(\d{4})$/i.exec(value);
 let iso=value;
 if(named){
  const month=months.indexOf(named[2].slice(0,3).toLowerCase())+1;if(!month)return "";
  iso=`${named[3]}-${String(month).padStart(2,"0")}-${named[1].padStart(2,"0")}`;
 }
 if(!/^\d{4}-\d\d-\d\d$/.test(iso))return "";
 const date=new Date(`${iso}T00:00:00Z`);
 return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===iso?iso:"";
}
/** The calendar day it is now in the signer's time zone, by the server's clock: `ahead` is how far that clock is ahead of this device's. */
export const dayNow=(ahead:number,timeZone?:string,now=Date.now()):string=>dayIn(timeZone)(now+ahead);
/** The calendar day of a moment in a time zone, or in this device's own when it is left out. */
export function dayIn(timeZone?:string):(moment:string|number|Date)=>string{
 const format=new Intl.DateTimeFormat("en-US",{timeZone,year:"numeric",month:"2-digit",day:"2-digit"});
 return moment=>{const part=Object.fromEntries(format.formatToParts(new Date(moment)).map(({type,value})=>[type,value]));return `${part.year.padStart(4,"0")}-${part.month}-${part.day}`;};
}
export const ownTimeZone=()=>new Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC";
export function knownTimeZone(timeZone:string):boolean{try{return !!new Intl.DateTimeFormat("en-US",{timeZone});}catch{return false;}}
