export type Person={name:string;email:string};
const words=(text:string,split:RegExp)=>text.split(split).filter(Boolean);
/** Without a stored name, the part before the @ stands in: "nora.reed@example.test" reads "Nora Reed". */
export const personName=({name,email}:Person)=>
 name.trim()||words(email.split("@")[0],/[._-]+/).map(word=>word[0].toUpperCase()+word.slice(1)).join(" ")||email;
export const personInitials=(name:string)=>{const [a="",b]=words(name,/\s+/);return (b?a[0]+b[0]:a.slice(0,2)).toUpperCase();};
