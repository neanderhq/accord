// Accents, &, apostrophes and other scripts are ordinary in a file name. Only characters that can
// change where a file is saved or how its name reads are refused.
const unsafe=/[/\\<>\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/gu;
export const MAX_FILE_NAME=120;
/** The name to store, or what to change about it. */
export function checkFileName(value:string):{name:string;problem?:undefined}|{name?:undefined;problem:string}{
  const name=value.normalize("NFC").trim(),found=[...new Set(name.match(unsafe))],shown=[...name.replace(unsafe,"\u25a1")].slice(0,60).join("");
  if(!name)return {problem:"This file has no name. Rename it and upload it again."};
  if(!name.isWellFormed())return {problem:"This file\u2019s name can\u2019t be read. Rename it and upload it again."};
  if(found.length){
    const visible=found.filter(character=>/[/\\<>]/.test(character)),hidden=visible.length<found.length;
    return {problem:`\u201c${shown}\u201d has ${[...visible,...(hidden?["an invisible character"]:[])].join(" and ")} in its name. Rename the file without ${found.length>1?"them":"it"} and upload it again.`};
  }
  if(name.length>MAX_FILE_NAME)return {problem:`\u201c${shown}\u2026\u201d has a name longer than ${MAX_FILE_NAME} characters. Shorten it and upload it again.`};
  return {name};
}

/** The name of an envelope that nobody has named yet. */
export function titleFromFile(name:string){return name.replace(/\.[a-z]+$/i,"").replace(/[_\s]+/g," ").trim()||name;}
