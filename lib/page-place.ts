import type { Field,Geometry } from "./model";
// Fields are stored in PDF points on the unturned page, from its lower left. The screen shows the turned page from its upper left.
export type Area={x:number;y:number;width:number;height:number};
export const pageSize=(page:Geometry)=>page.rotation%180?{width:page.height,height:page.width}:{width:page.width,height:page.height};
const turn:Record<number,(u:number,v:number)=>[number,number]>={0:(u,v)=>[u,1-v],90:(u,v)=>[v,u],180:(u,v)=>[1-u,v],270:(u,v)=>[1-v,1-u]};
/** Where a stored field is on the shown page, as parts of its width and height. */
export function placeOnPage(field:Area,page:Geometry):{left:number;top:number;width:number;height:number}{
 const at=(x:number,y:number)=>turn[page.rotation]((x-page.x)/page.width,(y-page.y)/page.height);
 const [a,b]=at(field.x,field.y),[c,d]=at(field.x+field.width,field.y+field.height);
 return {left:Math.min(a,c),top:Math.min(b,d),width:Math.abs(c-a),height:Math.abs(d-b)};
}
const back:typeof turn={0:(a,b)=>[a,1-b],90:(a,b)=>[b,a],180:(a,b)=>[1-a,b],270:(a,b)=>[1-b,1-a]};
const between=(value:number,low:number,high:number)=>Math.max(low,Math.min(value,Math.max(low,high)));
const hundredth=(value:number)=>Math.round(value*100)/100;
/** The other way round: what to store for a rectangle on the shown page. It is moved, and if need be made smaller, to stay inside. */
export function areaOnPage(place:{left:number;top:number;width:number;height:number},page:Geometry):Area{
 const w=Math.min(1,place.width),h=Math.min(1,place.height),left=between(place.left,0,1-w),top=between(place.top,0,1-h);
 const [u1,v1]=back[page.rotation](left,top),[u2,v2]=back[page.rotation](left+w,top+h);
 const width=hundredth(Math.abs(u2-u1)*page.width),height=hundredth(Math.abs(v2-v1)*page.height);
 return {x:between(hundredth(page.x+Math.min(u1,u2)*page.width),page.x,page.x+page.width-width),y:between(hundredth(page.y+Math.min(v1,v2)*page.height),page.y,page.y+page.height-height),width,height};
}
// How big a new field is on the shown page, in points, on paper of about letter or A4 size.
const newSize:Record<Field["type"],[number,number]>={signature:[168,36],initials:[62,34],name:[160,24],date:[104,24],text:[172,24],checkbox:[20,20]};
export function newFieldSize(type:Field["type"],page:Geometry){
 const size=pageSize(page),scale=between(Math.min(size.width,size.height)/612,.6,2);
 return {width:Math.max(12,newSize[type][0]*scale)/size.width,height:Math.max(12,newSize[type][1]*scale)/size.height};
}
