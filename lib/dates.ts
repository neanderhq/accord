// The one way the workspace writes dates: Nov 27, 2026, with a 24-hour time.
const day={day:"numeric",month:"short",year:"numeric"} as const,minute={hour:"2-digit",minute:"2-digit"} as const;
const write=(options:Intl.DateTimeFormatOptions)=>{const format=new Intl.DateTimeFormat("en-US",{...options,...(options.hour?{hourCycle:"h23"}:{})});return (value:string)=>format.format(new Date(value));};
export const formatDay=write(day);
export const formatMinute=write({...day,...minute});
const utcMinute=write({...day,...minute,timeZone:"UTC"});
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
