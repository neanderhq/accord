// Opt-in loopback-only fictional signing proxy for an ordinary browser tab.
// Does not open a database, forward API calls, or record submitted signatures.
import http from "node:http";
import { pathToFileURL } from "node:url";
import { PDFDocument } from "pdf-lib";
import { signaturePng } from "../tests/helpers/signature-image.mjs";
const upstream=new URL(process.env.ACCORD_SIGNATURE_APP_ORIGIN||"http://127.0.0.1:56327");
if(upstream.protocol!=="http:"||!["127.0.0.1","localhost","[::1]"].includes(upstream.hostname)||upstream.username||upstream.password)throw new Error("Use a loopback HTTP app origin.");
const upstreamPort=Number(upstream.port||80);
const port=Number(process.env.ACCORD_SIGNATURE_FIXTURE_PORT||56328),token="fictional-signature-upload",base=`/api/sign/${token}`;
const pdf=await PDFDocument.create();pdf.addPage([600,800]).drawText("FICTIONAL SIGNATURE UPLOAD PREVIEW",{x:40,y:740,size:16});const bytes=Buffer.from(await pdf.save());
const field=(id,type,x,y,width=180)=>({id,documentId:"fictional-document",recipientId:"fictional-recipient",type,page:0,x,y,width,height:40,required:true});
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
export const server=http.createServer(async(req,res)=>{
 const json=(value,status=200)=>{res.writeHead(status,{...headers,"Content-Type":"application/json"});res.end(JSON.stringify(value));};
 // Accept origin-form targets only. Reject escapes and dot segments rather than
 // normalizing them into a different resource or a network-path URL.
 const target=req.url;
 if(typeof target!=="string"||target.length>8192||/[\s\\]/.test(target)||!/^\/(?!\/)[A-Za-z0-9_./-]*(?:\?[A-Za-z0-9_.,~!$&'()*+;=:@%/?-]*)?$/.test(target))return json({error:"Invalid fixture path."},400);
 const path=target.split("?")[0];
 if(path.split("/").some(part=>part==="."||part===".."))return json({error:"Invalid fixture path."},400);
 if(req.method==="GET"&&path===base)return json({branding:{name:"Northstar Studio",color:"#2563eb",logo:null},id:"fictional-envelope",title:"Fictional signature upload",state:"sent",now:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),recipient:{id:"fictional-recipient",name:"Avery Morgan",email:"avery@client.test",consented:true},fields:[field("fictional-signature-1","signature",60,540),field("fictional-signature-2","signature",60,440),field("fictional-initials","initials",60,340,100)],documents:[{id:"fictional-document",name:"Fictional agreement.pdf",sha256:"0".repeat(64),size:bytes.length,geometry:[{x:0,y:0,width:600,height:800,rotation:0}]}]});
 if(req.method==="GET"&&path===base+"/document"){res.writeHead(200,{...headers,"Content-Type":"application/pdf"});return res.end(bytes);}
 if(req.method==="GET"&&path==="/fixture-signature.png"){res.writeHead(200,{...headers,"Content-Type":"image/png","Content-Disposition":"attachment; filename=fictional-signature.png"});return res.end(signaturePng());}
 // Never forward writes, including consent or signature submissions.
 if(path.startsWith("/api/")||!["GET","HEAD"].includes(req.method))return json({error:"This is a fictional preview. Nothing is submitted or saved.",code:"FIXTURE_ONLY"},400);
 if(path==="/"){res.writeHead(302,{Location:`/sign/${token}`,...headers});return res.end();}
 if(path!==`/sign/${token}`&&!path.startsWith("/_next/static/")&&!path.startsWith("/pdfjs/")&&path!=="/favicon.ico")return json({error:"Non-fixture request blocked."},404);
 // The request target can only affect the validated path, never the authority.
 // Resolve every configured loopback alias to fixed IPv4; forward no credentials.
 const forward=http.request({protocol:"http:",hostname:"127.0.0.1",port:upstreamPort,path:target,method:req.method,headers:{accept:req.headers.accept||"*/*"}},response=>{res.writeHead(response.statusCode,{...response.headers,...headers});response.pipe(res);});
 forward.on("error",()=>json({error:"Start the app on the configured loopback origin first."},502));forward.end();
});
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)server.listen(port,"127.0.0.1",()=>console.log(`Fictional signer: http://127.0.0.1:${port}/sign/${token}\nSample image: http://127.0.0.1:${port}/fixture-signature.png\nNothing is submitted or saved.`));
