import { IMAGE_PREFIX,parseSignatureImage,SIGNATURE_FILE_BYTES,SIGNATURE_IMAGE_BYTES,signatureSource } from "./signature-image";
/** Decode locally and strip metadata, including JPEG orientation, into the persisted raster. */
export async function readSignatureImage(file:File){
 if(file.size>SIGNATURE_FILE_BYTES)throw new Error("This file is too large. Choose a PNG or JPEG up to 128 KiB (131,072 bytes).");
 signatureSource(new Uint8Array(await file.arrayBuffer()),file.type);
 const url=URL.createObjectURL(file);
 try{
  const image=new Image();image.src=url;
  await image.decode().catch(()=>{throw new Error("This picture couldn’t be opened. Choose another PNG or JPEG.");});
  if(!image.naturalWidth||!image.naturalHeight||Math.max(image.naturalWidth,image.naturalHeight)>2048)throw new Error("Choose a picture no larger than 2048 × 2048 pixels.");
  for(const most of [512,384,256,192,128,96,64]){
   const scale=Math.min(1,most/Math.max(image.naturalWidth,image.naturalHeight)),canvas=document.createElement("canvas");
   canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
   canvas.getContext("2d")!.drawImage(image,0,0,canvas.width,canvas.height);
   const data=canvas.toDataURL("image/png");
   if(atob(data.split(",")[1]).length<=SIGNATURE_IMAGE_BYTES){const value=IMAGE_PREFIX+data;parseSignatureImage(value);return value;}
  }
  throw new Error("This picture has too much detail. Choose a simpler picture of your signature.");
 }finally{URL.revokeObjectURL(url);}
}
