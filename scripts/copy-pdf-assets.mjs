import { mkdirSync, cpSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const require=createRequire(import.meta.url), root=dirname(require.resolve("pdfjs-dist/package.json"));
mkdirSync("public/pdfjs",{recursive:true});
// The legacy build runs in older browsers. It still expects Promise.withResolvers, which Safari before
// 17.4 lacks, so the worker gets it here and the page in lib/pdfjs.ts. Library and worker must match.
const withResolvers="Promise.withResolvers??=function(){let resolve,reject;const promise=new this((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};\n";
writeFileSync("public/pdfjs/pdf.worker.min.mjs",withResolvers+readFileSync(join(root,"legacy/build/pdf.worker.min.mjs"),"utf8"));
cpSync(join(root,"standard_fonts"),"public/pdfjs/standard_fonts",{recursive:true});
cpSync(join(root,"cmaps"),"public/pdfjs/cmaps",{recursive:true});
cpSync(join(root,"wasm"),"public/pdfjs/wasm",{recursive:true});
