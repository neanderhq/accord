export async function handler(event) {
  const origin=new URL(process.env.ACCORD_APP_ORIGIN);
  if(origin.protocol!=="https:"||typeof event?.authorization!=="string"||event.authorization.length<32){
    throw new Error("Accord managed job bindings are incomplete");
  }
  const response=await fetch(new URL("/api/jobs/tick",origin),{
    method:"POST",
    headers:{Authorization:`Bearer ${event.authorization}`},
    redirect:"error",
    signal:AbortSignal.timeout(25000),
  });
  if(!response.ok)throw new Error(`Accord job endpoint returned HTTP ${response.status}`);
  return {processed:true};
}
