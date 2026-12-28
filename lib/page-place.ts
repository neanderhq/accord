import type { Geometry } from "./model";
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
