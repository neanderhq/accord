// The legacy build runs in older browsers, but still expects Promise.withResolvers, which Safari before
// 17.4 lacks. scripts/copy-pdf-assets.mjs adds the same to the worker.
export async function loadPdfjs(){
 Promise.withResolvers??=function<T>(){
  let resolve!:(value:T|PromiseLike<T>)=>void,reject!:(reason?:unknown)=>void;
  const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
 };
 const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
 pdfjs.GlobalWorkerOptions.workerSrc="/pdfjs/pdf.worker.min.mjs";
 return pdfjs;
}
