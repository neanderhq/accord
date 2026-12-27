// Safari refuses history writes after about 100 in a short time. Next.js writes history while React
// renders, so one refusal would replace the whole page with an error. Refusals end here instead:
// the page carries on with an address that is behind, and callers can ask whether one happened.
let refused=0;
export function refusedWrites(){return refused;}
export function guardHistory(){
 for(const kind of ["pushState","replaceState"] as const){
  const real=history[kind].bind(history);
  history[kind]=(...write)=>{
   try{real(...write);}catch(error){if((error as Error).name!=="SecurityError")throw error;refused++;}
  };
 }
}
