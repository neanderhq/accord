/** Copies text that is still being fetched. Safari only allows it when the clipboard is asked during the click itself. */
export async function copyText(pending:Promise<string>):Promise<{text:string;copied:boolean}>{
  let copied=false;
  try{
    if(typeof ClipboardItem==="undefined")await navigator.clipboard.writeText(await pending);
    else await navigator.clipboard.write([new ClipboardItem({"text/plain":pending.then(text=>new Blob([text],{type:"text/plain"}))})]);
    copied=true;
  }catch{/* Refused, or the text never came: the next line throws that problem. */}
  return {text:await pending,copied};
}
