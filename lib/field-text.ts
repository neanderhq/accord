// How a typed answer is laid out in its field. The signing page and the signed PDF use the same rule.
export const MAX_TEXT_SIZE=12,MIN_TEXT_SIZE=7;
const LINE=1.2;
export const SIDE=3;
// Helvetica advance widths per 1000 units, for the characters that valuesInput accepts.
const LATIN=[278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const LATIN_1=[278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
const OTHER:Record<string,number>={"\u2018":222,"\u2019":222,"\u201c":333,"\u201d":333,"\u2013":556,"\u2014":1000,"\u2026":1000,"\u20ac":556};
export type Box={width:number;height:number};
/** The box as the reader sees it: a page turned by 90 or 270 degrees swaps its sides. */
export const displayedBox=(field:Box,rotation=0):Box=>rotation%180?{width:field.height,height:field.width}:{width:field.width,height:field.height};
export function textWidth(text:string,size=1){let total=0;for(const character of text){const code=character.charCodeAt(0);total+=OTHER[character]??(code<127?LATIN[code-32]:LATIN_1[code-160])??1000;}return total*size/1000;}
function wrap(text:string,width:number,size:number){
  if(textWidth(text,size)<=width)return [text];
  const lines:string[]=[];let line="";
  for(let word of text.split(" ").filter(Boolean)){
    if(line&&textWidth(line+" "+word,size)<=width){line+=" "+word;continue;}
    if(line)lines.push(line);
    while(word.length>1&&textWidth(word,size)>width){let end=word.length-1;while(end>1&&textWidth(word.slice(0,end),size)>width)end--;lines.push(word.slice(0,end));word=word.slice(end);}
    line=word;
  }
  return line?[...lines,line]:lines;
}
/** The largest size at which the text fits, on as many lines as it needs. `readable` is false below the smallest size we accept. */
export function fitText(text:string,box:Box):{size:number;lines:string[];lead:number;readable:boolean}{
  const width=box.width-2*SIDE,height=box.height-4;
  for(let size=Math.min(MAX_TEXT_SIZE,height);;size=size>MIN_TEXT_SIZE?Math.max(MIN_TEXT_SIZE,size-.5):size*.9){
    const lines=wrap(text,width,size);
    if(size<.5||size+(lines.length-1)*size*LINE<=height&&lines.every(line=>textWidth(line,size)<=width))return {size,lines,lead:size*LINE,readable:size>=MIN_TEXT_SIZE};
  }
}
/** How many of the first characters fit at a readable size. */
export function textRoom(text:string,box:Box){
  let fits=0,over=text.length+1;
  while(over-fits>1){const middle=(fits+over)>>1;if(fitText(text.slice(0,middle),box).readable)fits=middle;else over=middle;}
  return fits;
}
export function tooLong(text:string,box:Box){
  if(fitText(text,box).readable)return null;
  const extra=text.length-textRoom(text,box);
  return `This answer is too long for its space in the document. Shorten it by about ${extra} ${extra===1?"character":"characters"}.`;
}
